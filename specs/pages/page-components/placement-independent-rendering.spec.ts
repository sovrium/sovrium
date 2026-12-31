/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  componentSlotsOf,
  isSingleComponentSlot,
} from '@/domain/models/app/pages/components/component-types/component-type-union'
import { ComponentTypeSchema } from '@/domain/models/app/pages/components/component-types/component-type-union-definitions'
import { test, expect } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { AppEncoded } from '@/domain/models/app'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for placement-independent rendering — a component renders the same
 * whether it is written on the page, nested inside a container, or declared
 * once in `app.components` and placed by `{ component: name }`.
 *
 * Source: docs/user-stories/as-developer/pages/page-components.md
 * User Story: US-PAGES-PAGE-COMPONENTS-005
 *
 * THE CLASS. Several components read something the page resolves around them —
 * a record for a form bound to one record, the path for a derived breadcrumb,
 * the rows for a data-bound list, the headings for a table of contents — and a pass that walked
 * only the top level of the page, or ran before the references were expanded, would leave the
 * component empty and say nothing. Every installed library block reaches a page as a reference, so
 * a pass that missed references would ship that block blank.
 *
 * EVERY SPEC CARRIES ITS CONTROL: the same component written inline on the same
 * page, asserted first, so an empty nested or referenced copy is attributable
 * to its placement and nothing else.
 */

const FULL_ACCESS = { read: 'all', create: 'all', update: 'all', delete: 'all' } as const

/** A customer-edit form bound to the record the route names. */
const customerForm = (id: string) =>
  ({
    type: 'form',
    props: { id },
    action: { type: 'crud', operation: 'update', table: 'customers' },
    dataSource: { table: 'customers', mode: 'single', param: 'id' },
  }) as const

/** A breadcrumb derived from the path. */
const pathCrumb = (id: string) =>
  ({
    type: 'breadcrumb',
    props: { id },
    derive: 'path',
    labels: { customers: 'Customers', edit: 'Edit' },
    separator: '/',
  }) as const

/** A table-bound list of customers. */
const customerList = (id: string) =>
  ({
    type: 'list',
    props: { id },
    dataSource: { table: 'customers' },
    listDisplay: { itemTemplate: { title: '$record.name', subtitle: '$record.city' } },
  }) as const

/**
 * One customer-edit page holding each component three times: inline, nested
 * in a container, and placed by reference. Nothing else differs between the
 * three copies but their `id`.
 */
const placementApp = {
  name: 'atelier-clients',
  tables: [
    {
      id: 1,
      name: 'customers',
      permissions: FULL_ACCESS,
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        { id: 2, name: 'city', type: 'single-line-text' },
      ],
    },
  ],
  components: [
    { name: 'customer-editor', ...customerForm('referenced-form') },
    { name: 'customer-trail', ...pathCrumb('referenced-crumb') },
    { name: 'customer-directory', ...customerList('referenced-list') },
    {
      name: 'customer-toc',
      type: 'toc',
      props: { id: 'referenced-toc' },
    },
    {
      name: 'customer-panel',
      type: 'sheet',
      id: 'customer-detail',
      dataSource: { table: 'customers' },
      recordFields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'city', type: 'single-line-text' },
      ],
    },
  ],
  pages: [
    {
      name: 'edit-customer',
      path: '/customers/:id/edit',
      meta: { lang: 'en-US', title: 'Edit customer', description: 'Edit one customer' },
      components: [
        pathCrumb('inline-crumb'),
        { type: 'container', children: [pathCrumb('nested-crumb')] },
        { component: 'customer-trail' },
        { type: 'toc', props: { id: 'inline-toc' } },
        { type: 'container', children: [{ type: 'toc', props: { id: 'nested-toc' } }] },
        { component: 'customer-toc' },
        { type: 'text', element: 'h2', content: 'Identity' },
        customerForm('inline-form'),
        { type: 'container', children: [customerForm('nested-form')] },
        { component: 'customer-editor' },
        { type: 'text', element: 'h2', content: 'Directory' },
        customerList('inline-list'),
        { type: 'container', children: [customerList('nested-list')] },
        { component: 'customer-directory' },
        {
          type: 'table',
          props: { id: 'customer-grid' },
          dataSource: { table: 'customers' },
          columns: [
            { field: 'name', label: 'Customer' },
            { field: 'city', label: 'City' },
          ],
          onRowClick: { action: 'openSheet', component: 'customer-detail' },
        },
        { component: 'customer-panel' },
      ],
    },
  ],
} as const

const TWO_CUSTOMERS = [
  "INSERT INTO customers (name, city) VALUES ('Atelier Nord SARL', 'Lille')",
  "INSERT INTO customers (name, city) VALUES ('Reliure Moreau', 'Lyon')",
]

/** The value of the `name` input of the form whose host has `id`. */
const nameInput = (page: Page, id: string) => page.locator(`#${id} [name="name"]`)

/** The crumbs of the breadcrumb whose host has `id`, separators excluded. */
const crumbsOf = async (page: Page, id: string): Promise<readonly string[]> =>
  (await page.locator(`#${id} li`).filter({ hasNotText: '/' }).allInnerTexts()).map((crumb) =>
    crumb.trim()
  )

test.describe('US-PAGES-PAGE-COMPONENTS-005: Placement-independent rendering', () => {
  // ─── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-COMPONENTS-PLACEMENT-001: a form bound to one record pre-fills its fields when nested inside a container',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the customer-edit page, and the customer « Atelier Nord SARL »
      await startServerWithSchema(placementApp)
      await executeQuery([...TWO_CUSTOMERS])

      // WHEN: the operator opens the edit page of that customer
      await page.goto('/customers/1/edit')
      await waitForIslandReady(page)

      // THEN (control): the form written on the page is pre-filled
      await expect(nameInput(page, 'inline-form')).toHaveValue('Atelier Nord SARL')

      // THEN: the identical form nested in a container is pre-filled too —
      // an empty one would save blanks over the record on submit
      await expect(nameInput(page, 'nested-form')).toHaveValue('Atelier Nord SARL')
    }
  )

  test(
    'APP-COMPONENTS-PLACEMENT-002: a form bound to one record pre-fills its fields when placed through a component reference',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the customer-edit page, whose third form is a reusable
      // component placed by reference — how a library edit form reaches a page
      await startServerWithSchema(placementApp)
      await executeQuery([...TWO_CUSTOMERS])

      // WHEN: the operator opens the edit page of the second customer
      await page.goto('/customers/2/edit')
      await waitForIslandReady(page)

      // THEN (control): the inline form shows that customer
      await expect(nameInput(page, 'inline-form')).toHaveValue('Reliure Moreau')

      // THEN: the referenced form shows the same record, field by field
      await expect(nameInput(page, 'referenced-form')).toHaveValue('Reliure Moreau')
      await expect(page.locator('#referenced-form [name="city"]')).toHaveValue('Lyon')
    }
  )

  test(
    'APP-COMPONENTS-PLACEMENT-003: a breadcrumb derived from the path builds its trail when placed through a component reference',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the customer-edit page, whose third breadcrumb is a reusable
      // component placed by reference
      await startServerWithSchema(placementApp)
      await executeQuery([...TWO_CUSTOMERS])

      // WHEN: the operator opens /customers/1/edit
      await page.goto('/customers/1/edit')

      // THEN (control): the inline breadcrumb has one crumb per path segment
      expect(await crumbsOf(page, 'inline-crumb')).toEqual(['Customers', '1', 'Edit'])

      // THEN: the nested and the referenced breadcrumbs build the same trail
      expect(await crumbsOf(page, 'nested-crumb')).toEqual(['Customers', '1', 'Edit'])
      expect(await crumbsOf(page, 'referenced-crumb')).toEqual(['Customers', '1', 'Edit'])
    }
  )

  // ─── @regression test ─────────────────────────────────────────────────────
  // The class guard: every page-content-sensitive component, three times on one
  // page. A new pass that forgets nested or referenced components fails here.

  test(
    'APP-COMPONENTS-PLACEMENT-REGRESSION: every component that reads the page renders the same inline, nested and through a reference',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      createAuthenticatedUser,
      signOut,
    }) => {
      await startServerWithSchema(placementApp)
      await executeQuery([...TWO_CUSTOMERS])
      await page.goto('/customers/1/edit')
      await waitForIslandReady(page)

      await test.step('APP-COMPONENTS-PLACEMENT-001: a form bound to one record pre-fills its fields when nested inside a container', async () => {
        await expect(nameInput(page, 'nested-form')).toHaveValue('Atelier Nord SARL')
      })

      await test.step('APP-COMPONENTS-PLACEMENT-002: a form bound to one record pre-fills its fields when placed through a component reference', async () => {
        await expect(nameInput(page, 'referenced-form')).toHaveValue('Atelier Nord SARL')
      })

      await test.step('APP-COMPONENTS-PLACEMENT-003: a breadcrumb derived from the path builds its trail when placed through a component reference', async () => {
        expect(await crumbsOf(page, 'referenced-crumb')).toEqual(['Customers', '1', 'Edit'])
      })

      await test.step('A data-bound list mounts inline, nested and through a reference', async () => {
        for (const id of ['inline-list', 'nested-list', 'referenced-list']) {
          await expect(page.locator(`#${id}`)).toHaveAttribute('data-island', 'list')
          await waitForIslandReady(page, `#${id}`)
          await expect(page.locator(`#${id} [data-list-item]`)).toHaveCount(2)
        }
      })

      await test.step('A table of contents lists the headings inline, nested and through a reference', async () => {
        for (const id of ['inline-toc', 'nested-toc', 'referenced-toc']) {
          await expect(page.locator(`#${id}`).getByRole('link', { name: 'Identity' })).toBeVisible()
          await expect(
            page.locator(`#${id}`).getByRole('link', { name: 'Directory' })
          ).toBeVisible()
        }
      })

      await test.step('A record drawer declared inside a referenced template stays closed, then opens on a row click', async () => {
        // The grid's row click is wired to a drawer that reaches the page only
        // through `{ component: 'customer-panel' }` — the tagging pass that keeps
        // such a drawer closed until a row names it must see the expanded tree.
        await waitForIslandReady(page, '[data-island="record-drawer"]')
        await expect(page.getByRole('dialog')).toHaveCount(0)
        await page.getByRole('row').filter({ hasText: 'Reliure Moreau' }).click()
        const drawer = page.getByRole('dialog')
        await expect(drawer).toBeVisible()
        await expect(drawer.locator('input').first()).toHaveValue('Reliure Moreau')
      })

      {
        await test.step('APP-COMPONENTS-PLACEMENT-REGRESSION-2: a signed-in reader uses blocks placed by reference exactly as blocks written inline', async () => {
          await startServerWithSchema(teamWorkApp, { freshDatabase: true })
          const { user: admin } = await createAuthenticatedAdmin({
            email: 'lea.martin@fernhill.example',
          })
          await executeQuery(
            `INSERT INTO tasks (title, owner) VALUES ('Draft the renewal proposal', '${admin.id}')`
          )
        })

        await test.step('APP-COMPONENTS-PLACEMENT-004: the referenced "my tasks" list reads the signed-in user', async () => {
          await page.goto('/my-work')
          await waitForIslandReady(page, '#referenced-tasks')
          await expect(page.locator('#referenced-tasks [data-list-item]')).toHaveCount(1)
        })

        await test.step('APP-COMPONENTS-PLACEMENT-005: the referenced create dialog opens on its form', async () => {
          await page.goto('/backlog')
          await page.locator('#open-new-task-btn').click()
          await expect(page.getByRole('dialog').getByLabel('Task')).toBeVisible()
        })

        await test.step('APP-COMPONENTS-PLACEMENT-006: a member the form refuses is answered 404', async () => {
          await signOut()
          await createAuthenticatedUser({
            email: 'jonas.weber@fernhill.example',
            name: 'Jonas Weber',
          })
          expect((await page.request.get('/backlog')).status()).toBe(404)
        })
      }

      // Reboot: the studio's notes page, whose cards, items and messages hold
      // the note's remark in their named slots.
      await test.step('APP-COMPONENTS-PLACEMENT-009: a component in a single-component slot shows a record value as text', async () => {
        await startServerWithSchema(studioNotesApp, { freshDatabase: true })
        await executeQuery([...ONE_NOTE])
        await page.goto('/notes')
        await expect(slotOf(page, 'note-card', 'card-action')).toContainText(MARKUP_REMARK)
        await expect(slotOf(page, 'note-item', 'item-media')).toContainText(MARKUP_REMARK)
      })

      await test.step('APP-COMPONENTS-PLACEMENT-007: a template placed in a card footer shows a record value passed through its vars as text', async () => {
        await expect(slotOf(page, 'note-card', 'card-content')).toContainText(MARKUP_REMARK)
        await expect(slotOf(page, 'note-card', 'card-footer')).toContainText(MARKUP_REMARK)
        await expect(page.locator('[data-planted]')).toHaveCount(0)
      })

      await test.step('APP-COMPONENTS-PLACEMENT-008: a template placed in an item header and a message footer shows a record value passed through its vars as text', async () => {
        await expect(slotOf(page, 'note-item', 'item-header')).toContainText(MARKUP_REMARK)
        await expect(slotOf(page, 'note-message', 'message-footer')).toContainText(MARKUP_REMARK)
        await expect(page.locator('[data-planted]')).toHaveCount(0)
      })

      // Reboot: the order desk, whose card footers and item headers hold text
      // gated on a role and on what the caller may do. Each step signs in its
      // own admin and member, so the three share one database.
      const desk = (step: string) => ({
        asAdmin: () =>
          createAuthenticatedAdmin({ email: `lea.moreau.${step}@atelier-gres.example` }),
        asMember: () =>
          createAuthenticatedUser({
            email: `jonas.weber.${step}@atelier-gres.example`,
            name: 'Jonas Weber',
          }),
        signOut,
      })

      await test.step('APP-COMPONENTS-PLACEMENT-010: a template gated on a role and placed in a card footer reaches only the readers that role admits', async () => {
        await startServerWithSchema(orderDeskApp, { freshDatabase: true })
        await expectServedToAdminsOnly(page, '/orders', [MARGIN_NOTE], desk('010'))
      })

      await test.step('APP-COMPONENTS-PLACEMENT-011: a component gated on a role and written inline in an item header reaches only the readers that role admits', async () => {
        await expectServedToAdminsOnly(page, '/orders', [SUPPLIER_COST], desk('011'))
      })

      await test.step('APP-COMPONENTS-PLACEMENT-012: a component gated on what the caller may do reaches only the callers who may, in a card footer and in an item header', async () => {
        await expectServedToAdminsOnly(page, '/team', [REASSIGN_TOOLS, ACCOUNT_AUDIT], desk('012'))
      })

      // Reboot: one page holding every declared slot of every type.
      await test.step('APP-COMPONENTS-PLACEMENT-013: every declared slot of every component type withholds a gated component from the readers its gate excludes', async () => {
        expect(
          SLOT_CASES.map((slotCase) => slotCase.type).filter(
            (type) => SLOT_HOSTS[type] === undefined
          )
        ).toEqual([])
        expect(SLOT_CASES.length).toBeGreaterThanOrEqual(12)
        const markers = SLOT_CASES.flatMap((slotCase) =>
          slotCase.templateMarker === undefined
            ? [slotCase.inlineMarker]
            : [slotCase.inlineMarker, slotCase.templateMarker]
        )
        await startServerWithSchema(slotCensusApp, { freshDatabase: true })
        await createAuthenticatedAdmin({ email: 'lea.moreau.census@atelier-gres.example' })
        expect(await markersServed(page, '/census', markers)).toEqual(markers)
        await signOut()
        await page.context().clearCookies()
        expect(await markersServed(page, '/census', markers)).toEqual([])
      })

      // Reboot: the trade desk, whose data components and record drawers sit
      // in slots and a breakpoint beside the same components among children.
      await test.step('APP-COMPONENTS-PLACEMENT-018: a data component placed in a card footer serves a reader the table refuses no field list, no select option and no row, as among children', async () => {
        await startServerWithSchema(tradeDeskApp, { freshDatabase: true })
        await executeQuery([...STUDIO_AND_BUYER])
        await createAuthenticatedAdmin({ email: 'lea.moreau.trade@atelier-gres.example' })
        expect(await occurrencesServed(page, '/trade-desk', TRADE_BAND)).toBeGreaterThan(0)
        expect(
          await occurrencesServed(page, '/studio-desk', RELATED_BUYERS)
        ).toBeGreaterThanOrEqual(2)
        await signOut()
        await page.context().clearCookies()
        expect(await markersServed(page, '/trade', TRADE_LEDGER_MARKERS)).toEqual([])
        expect(await markersServed(page, '/trade-desk', TRADE_LEDGER_MARKERS)).toEqual([])
      })

      await test.step('APP-COMPONENTS-PLACEMENT-020: a record drawer placed in a card footer or in a breakpoint shows a signed-out visitor no related section of a table they may not read', async () => {
        expect(await markersServed(page, '/studios', RELATED_MARKERS)).toEqual([])
        expect(await markersServed(page, '/studio-desk', RELATED_MARKERS)).toEqual([])
      })

      await test.step('APP-COMPONENTS-PLACEMENT-022: a list bound to a table the reader may not read is served without the option labels of its select fields, among children and in a card footer', async () => {
        await createAuthenticatedAdmin({ email: 'lea.moreau.list@atelier-gres.example' })
        expect(await occurrencesServed(page, '/buyer-list', TRADE_BAND)).toBeGreaterThanOrEqual(2)
        await signOut()
        await page.context().clearCookies()
        expect(await markersServed(page, '/buyer-list', TRADE_LEDGER_MARKERS)).toEqual([])
      })

      await test.step("APP-COMPONENTS-PLACEMENT-019: a table placed in a card footer with a filter on the current user shows the signed-in reader's own rows, as among children", async () => {
        const { user: jonas } = await createAuthenticatedUser({
          email: 'jonas.weber.trade@atelier-gres.example',
          name: 'Jonas Weber',
        })
        await signOut()
        const { user: camille } = await createAuthenticatedUser({
          email: 'camille.roux.trade@atelier-gres.example',
          name: 'Camille Roux',
        })
        await executeQuery([
          `INSERT INTO firings (label, owner) VALUES ('Firing 12, stoneware at 1280', '${camille.id}')`,
          `INSERT INTO firings (label, owner) VALUES ('Firing 13, porcelain at 1300', '${jonas.id}')`,
        ])
        await page.goto('/my-firings')
        const slotted = page.locator('#slot-firings')
        await expect(slotted).toContainText('Firing 12, stoneware at 1280')
        await expect(slotted).not.toContainText('Firing 13, porcelain at 1300')
      })

      // Reboot: the showroom, whose gallery cards, board cards and specimen
      // hold components gated on a role and on what the caller may do. Each
      // step signs in its own admin and member, so the four share one database.
      const showroom = (step: string) => ({
        asAdmin: () =>
          createAuthenticatedAdmin({ email: `lea.moreau.${step}@atelier-gres.example` }),
        asMember: () =>
          createAuthenticatedUser({
            email: `jonas.weber.${step}@atelier-gres.example`,
            name: 'Jonas Weber',
          }),
        signOut,
      })

      await test.step("APP-COMPONENTS-PLACEMENT-014: a component gated on a role in a gallery card, in its body or its hover overlay, reaches only the readers that role admits, in the HTML and in the gallery's properties", async () => {
        await startServerWithSchema(showroomApp, { freshDatabase: true })
        await page.context().clearCookies()
        await executeQuery([...TWO_PIECES])
        await expectCardTemplateServedToAdminsOnly(
          page,
          '/showroom',
          { gallery: [GLAZE_COST, KILN_BOOKING] },
          showroom('014')
        )
      })

      await test.step("APP-COMPONENTS-PLACEMENT-015: a component gated on a role in a board card reaches only the readers that role admits, in the HTML and in the board's properties", async () => {
        await expectCardTemplateServedToAdminsOnly(
          page,
          '/kiln-board',
          { kanban: [TRADE_BUYER] },
          showroom('015')
        )
      })

      await test.step('APP-COMPONENTS-PLACEMENT-016: a component gated on what the caller may do in a gallery card and in a board card reaches only the callers who may', async () => {
        await expectCardTemplateServedToAdminsOnly(
          page,
          '/studio-tools',
          { gallery: [PRICE_LIST_TOOLS], kanban: [GLAZER_TOOLS] },
          showroom('016')
        )
      })

      await test.step('APP-COMPONENTS-PLACEMENT-017: a component gated on a role inside a specimen is left out of the drawing and of the printed configuration for every reader the role excludes', async () => {
        const occurrences = async () =>
          (await (await page.request.get('/swatches')).text()).split(SPECIMEN_NOTE).length - 1
        await showroom('017').asAdmin()
        expect(await occurrences()).toBeGreaterThanOrEqual(2)
        await signOut()
        await showroom('017').asMember()
        await page.goto('/swatches')
        await expect(
          page.getByTestId('price-badge-specimen').locator('[data-specimen-stage]')
        ).toContainText('Trade price')
        expect(await occurrences()).toBe(0)
        await signOut()
        await page.context().clearCookies()
        expect(await occurrences()).toBe(0)
      })

      // Reboot: the member pages, whose link and image take their address
      // from a record value.
      await test.step("APP-COMPONENTS-PLACEMENT-021: a record value that begins a link's address or an image's source is written only when it is a web address or a path on this site, as inside HTML content", async () => {
        await startServerWithSchema(memberAddressesApp, { freshDatabase: true })
        await executeQuery(
          `INSERT INTO members (id, slug, website, portrait) VALUES
            (1, 'ada', 'https://ada.example/', 'https://ada.example/portrait.avif'),
            (2, 'eve', 'data:text/html,<p>Opening hours</p>', 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>')`
        )
        await page.goto('/members/ada')
        await expect(page.getByTestId('prop-site')).toHaveAttribute('href', 'https://ada.example/')
        await page.goto('/members/eve')
        await expect(page.getByTestId('content-site')).toHaveAttribute('href', '')
        await expect(page.getByTestId('prop-self')).toHaveAttribute('href', '/members/eve')
        await expect(page.locator('[href^="data:"], [src^="data:"]')).toHaveCount(0)
      })

      await test.step("APP-COMPONENTS-PLACEMENT-030: a record value that begins a badge's or a marker's link, an attachment's link or thumbnail, or an avatar's picture is written only when it is a web address or a path on this site", async () => {
        await executeQuery(MARGOT)
        await page.goto('/member-cards')
        await expect(page.locator('[href="https://ada.example/"]')).toHaveCount(3)
        await expect(page.locator('[src="https://ada.example/portrait.avif"]')).toHaveCount(2)
        await expect(
          page.locator(
            '[href^="data:"], [src^="data:"], [href^="javascript:"], [src^="javascript:"]'
          )
        ).toHaveCount(0)
        expect(await (await page.request.get('/member-cards')).text()).not.toContain(
          'javascript:show'
        )
      })

      // Reboot: the glaze ledger, whose edit forms, map, tree and list are
      // bound to tables their readers may not read, and whose public order
      // form writes to a table no visitor may read.
      await test.step('APP-COMPONENTS-PLACEMENT-023: an edit form bound to one record of a table the reader may not read leaves the page, with every field name and option label of the table, among children and in a card footer', async () => {
        await startServerWithSchema(glazeLedgerApp, { freshDatabase: true })
        await executeQuery([...GLAZE_LEDGER_ROWS])
        await createAuthenticatedAdmin({ email: 'lea.moreau.ledger@atelier-gres.example' })
        expect(
          await testIdsServed(page, '/glazes/1/edit', ['inline-glaze-form', 'slot-glaze-form'])
        ).toEqual(['inline-glaze-form', 'slot-glaze-form'])
        expect(await markersServed(page, '/glazes/1/edit', GLAZE_MARKERS)).toEqual(GLAZE_MARKERS)
        await signOut()
        await page.context().clearCookies()
        expect(
          await testIdsServed(page, '/glazes/1/edit', ['inline-glaze-form', 'slot-glaze-form'])
        ).toEqual([])
        expect(await markersServed(page, '/glazes/1/edit', GLAZE_MARKERS)).toEqual([])
      })

      await test.step('APP-COMPONENTS-PLACEMENT-025: a map and a tree bound to a table the reader may not read leave the page, with every field name of the table, among children and in a card footer', async () => {
        expect(
          await testIdsServed(page, '/kiln-sites', ['kiln-site-map', 'kiln-site-tree'])
        ).toEqual([])
        expect(await markersServed(page, '/kiln-sites', KILN_SITE_MARKERS)).toEqual([])
      })

      await test.step('APP-COMPONENTS-PLACEMENT-026: a list bound to a table the reader may not read leaves the page, with the field names its item template refers to', async () => {
        expect(await testIdsServed(page, '/glaze-list', ['glaze-list'])).toEqual([])
        expect(await markersServed(page, '/glaze-list', GLAZE_MARKERS)).toEqual([])
      })

      await test.step('APP-COMPONENTS-PLACEMENT-028: a component bound to a table the reader may not read leaves the page in the rows of a section and in a section bound to one record, as among children', async () => {
        const drawn = ['row-glaze-board', 'row-glaze-chart', 'day-glaze-board', 'day-glaze-chart']
        const served = async () => [
          ...(await testIdsServed(page, '/studio-days', drawn)),
          ...(await testIdsServed(page, '/studio-days/1', drawn)),
        ]
        await createAuthenticatedAdmin({ email: 'lea.moreau.days@atelier-gres.example' })
        expect(await served()).toEqual(drawn)
        expect(await markersServed(page, '/studio-days', GLAZE_MARKERS)).toEqual(GLAZE_MARKERS)
        await signOut()
        await page.context().clearCookies()
        expect(await served()).toEqual([])
        expect(await markersServed(page, '/studio-days', GLAZE_MARKERS)).toEqual([])
        expect(await markersServed(page, '/studio-days/1', GLAZE_MARKERS)).toEqual([])
      })

      await test.step("APP-COMPONENTS-PLACEMENT-029: a component bound to a table the reader may not read leaves a specimen's drawing and the footer of a card placed in a gallery card's hover overlay, with everything of the table", async () => {
        const overlay = ['overlay-glaze-chart', 'cone_rating']
        await createAuthenticatedAdmin({ email: 'lea.moreau.showcase@atelier-gres.example' })
        expect(await testIdsServed(page, '/glaze-showcase', ['specimen-glaze-board'])).toHaveLength(
          1
        )
        expect(await markersInIslandProps(page, '/glaze-showcase', 'gallery', overlay)).toEqual(
          overlay
        )
        await signOut()
        await page.context().clearCookies()
        expect(await testIdsServed(page, '/glaze-showcase', ['specimen-glaze-board'])).toEqual([])
        expect(await markersInIslandProps(page, '/glaze-showcase', 'gallery', overlay)).toEqual([])
        expect(await markersServed(page, '/glaze-showcase', GLAZE_MARKERS)).toEqual([])
      })

      await test.step("APP-COMPONENTS-PLACEMENT-032: a section drawing its own rows, placed in a card footer or a breakpoint of another section's row, is drawn for that row as among its children", async () => {
        await page.goto('/day-slots')
        for (const testId of ['child-slots', 'footer-slots', 'wide-slots']) {
          await expect(page.getByTestId(testId)).toHaveText([
            'Slot: Wheel throwing at 9',
            'Slot: Glazing at 2',
          ])
        }
        expect(await (await page.request.get('/day-slots')).text()).not.toContain('$record.')
      })

      await test.step('APP-COMPONENTS-PLACEMENT-024: an edit form bound to one record of a table whose reader may update it but not read it leaves the page for her, as the records API answers her update as one of a record that does not exist', async () => {
        await createAuthenticatedMember({ email: 'malik.benali.ledger@atelier-gres.example' })
        const update = await page.request.patch('/api/tables/kiln_logs/records/1', {
          data: { kiln_label: 'Kiln B, gas (relined)' },
        })
        expect(update.status()).toBe(404)
        expect(await testIdsServed(page, '/kiln-logs/1/edit', ['kiln-log-form'])).toEqual([])
        expect(await markersServed(page, '/kiln-logs/1/edit', KILN_LOG_MARKERS)).toEqual([])
      })

      await test.step('APP-COMPONENTS-PLACEMENT-031: a member who may read a table but not one of its fields is served no option label and no input of that field, in the rows of a section and in a section bound to one record', async () => {
        const paths = ['/firing-days/1', '/firing-day/1']
        await signOut()
        await createAuthenticatedAdmin({ email: 'lea.moreau.batches@atelier-gres.example' })
        for (const path of paths) {
          expect(await markersServed(page, path, KILN_BAND_MARKERS)).toEqual(KILN_BAND_MARKERS)
        }
        await signOut()
        await createAuthenticatedMember({ email: 'malik.benali.batches@atelier-gres.example' })
        expect(
          await testIdsServed(page, '/firing-day/1', ['day-batch-board', 'day-batch-form'])
        ).toHaveLength(2)
        for (const path of paths) {
          expect(await markersServed(page, path, KILN_BAND_MARKERS)).toEqual([])
        }
      })

      await test.step('APP-COMPONENTS-PLACEMENT-027: a public form writing to a table its visitor may not read asks a signed-out visitor its questions, with the options of its choice questions, and files her answer', async () => {
        await signOut()
        await page.context().clearCookies()
        const html = await (await page.request.get('/order')).text()
        expect(html).toContain('Cone 10 reduction')
        expect(html).not.toContain('margin_note')
        await page.goto('/order')
        await waitForIslandReady(page)
        await page.getByLabel('Your name').fill('Noémie Garnier')
        await page.getByRole('combobox', { name: 'Firing cone' }).click()
        await page.getByRole('option', { name: 'Cone 10 reduction' }).click()
        const submitted = page.waitForResponse(
          (r) =>
            r.url().includes('/api/forms/glaze-order/submissions') &&
            r.request().method() === 'POST'
        )
        await page.getByRole('button', { name: 'Submit' }).click()
        expect((await submitted).status()).toBe(201)
        const order = await executeQuery(
          `SELECT cone FROM glaze_orders WHERE customer_name = 'Noémie Garnier'`
        )
        expect(order.cone).toBe('Cone 10 reduction')
      })

      await test.step('APP-COMPONENTS-PLACEMENT-035: a card reference to a missing template is refused, naming it', async () => {
        const misspelt = { $ref: 'piece-lable', vars: { label: '$record.title' } }
        await expect(
          startServerWithSchema(boardCardApp([misspelt], [PIECE_LABEL_TEMPLATE]))
        ).rejects.toThrow(/piece-lable/)
        await expect(
          startServerWithSchema(galleryCardApp([misspelt], [PIECE_LABEL_TEMPLATE]))
        ).rejects.toThrow(/piece-lable/)
        const pieceTitle = { type: 'text', element: 'h3', content: '$record.title' }
        await startServerWithSchema(
          boardCardApp([pieceTitle, pieceLabelByRef], [PIECE_LABEL_TEMPLATE]),
          { freshDatabase: true }
        )
        await executeQuery(LABELLED_PIECES)
        await page.goto('/label-board')
        await expect(page.getByText('Porcelain cup, celadon', { exact: true })).toBeVisible()
      })

      await test.step('APP-COMPONENTS-PLACEMENT-033: a template placed by reference in a board card draws in every card, its variables filled from that card’s record', async () => {
        await expect(page.getByText('Stoneware bowl, ash glaze', { exact: true })).toBeVisible()
        await expect(page.getByText('Label: Stoneware bowl, ash glaze')).toBeVisible()
        await expect(page.getByText('Label: Porcelain cup, celadon')).toBeVisible()
        await expect(page.locator('body')).not.toContainText('$label')
        await expect(page.locator('body')).not.toContainText('$record')
      })

      await test.step('APP-COMPONENTS-PLACEMENT-034: a template placed by reference in a gallery card draws in its body and its hover overlay', async () => {
        await startServerWithSchema(labelledCardsApp, { freshDatabase: true })
        await executeQuery(LABELLED_PIECES)
        await page.goto('/label-gallery')
        const bowlTitle = page.getByText('Stoneware bowl, ash glaze', { exact: true })
        await expect(bowlTitle).toBeVisible()
        await expect(page.getByText('Label: Porcelain cup, celadon').first()).toBeVisible()
        const bowlCard = page.locator('[data-role="gallery-card"]').filter({ has: bowlTitle })
        await bowlCard.hover()
        await expect(
          bowlCard
            .locator('[data-role="gallery-card-overlay"]')
            .getByText('Label: Stoneware bowl, ash glaze')
        ).toBeVisible()
        await expect(page.locator('body')).not.toContainText('$label')
      })

      await test.step('APP-COMPONENTS-PLACEMENT-036: a template holding a data component, placed in a card, is refused; placed on the page, it is drawn', async () => {
        const pieceTitle = { type: 'text', element: 'h3', content: '$record.title' }
        const listByRef = { $ref: 'piece-list' }
        const board = boardCardApp([pieceTitle, listByRef], [PIECE_LIST_TEMPLATE])
        const gallery = galleryCardApp([pieceTitle, listByRef], [PIECE_LIST_TEMPLATE])
        for (const [app, card] of [
          [board, 'card'],
          [gallery, 'galleryCard'],
        ] as const) {
          const { exitCode, stderr } = await validateConfig(app)
          expect(exitCode, stderr).toBe(1)
          expect(stderr).toContain(
            `pages[0].components[0].${card}.children[1] places template "piece-list", which holds a data component (\`list\`): a card draws only components bound to its record. Place the \`list\` on the page instead.`
          )
          expect(stderr).not.toMatch(/Warning:.*piece-list/)
        }
        await expect(startServerWithSchema(board)).rejects.toThrow(
          /places template "piece-list"[\s\S]*Place the `list` on the page instead/
        )
        const boardPage = boardCardApp([pieceTitle], [PIECE_LIST_TEMPLATE])
        await startServerWithSchema(
          {
            ...boardPage,
            pages: boardPage.pages.map((labelBoard) => ({
              ...labelBoard,
              components: [...labelBoard.components, listByRef],
            })),
          },
          { freshDatabase: true }
        )
        await executeQuery(LABELLED_PIECES)
        await page.goto('/label-board')
        await expect(page.getByText('Stoneware bowl, ash glaze', { exact: true })).toHaveCount(2)
        await expect(page.getByText('Porcelain cup, celadon', { exact: true })).toHaveCount(2)
      })

      await test.step('APP-COMPONENTS-PLACEMENT-039: every data component placed anywhere in a card is refused by one run, naming where it is placed', async () => {
        const pieceTitle = { type: 'text', element: 'h3', content: '$record.title' }
        const listByRef = { $ref: 'piece-list' }
        const inlineList = PIECE_LIST_TEMPLATE.children[0]
        const showroom = {
          ...labelledCardsApp,
          components: [PIECE_LIST_TEMPLATE],
          pages: [
            {
              name: 'label-board',
              path: '/label-board',
              components: [
                {
                  type: 'kanban',
                  dataSource: { table: 'pieces' },
                  kanbanGroupBy: { field: 'stage' },
                  card: { children: [pieceTitle, { type: 'flex', children: [listByRef] }] },
                },
              ],
            },
            {
              name: 'label-gallery',
              path: '/label-gallery',
              components: [
                {
                  type: 'gallery',
                  dataSource: { table: 'pieces' },
                  galleryCard: {
                    children: [pieceTitle],
                    hoverOverlay: { children: [listByRef, inlineList] },
                  },
                },
              ],
            },
            {
              name: 'label-carousel',
              path: '/label-carousel',
              components: [
                {
                  type: 'carousel',
                  dataSource: { table: 'pieces' },
                  galleryCard: { children: [pieceTitle, listByRef] },
                },
              ],
            },
          ],
        }
        const { exitCode, stderr } = await validateConfig(showroom)
        expect(exitCode, stderr).toBe(1)
        const placements = [
          'pages[0].components[0].card.children[1].children[0] places template "piece-list", which holds',
          'pages[1].components[0].galleryCard.hoverOverlay.children[0] places template "piece-list", which holds',
          'pages[1].components[0].galleryCard.hoverOverlay.children[1] is',
          'pages[2].components[0].galleryCard.children[1] places template "piece-list", which holds',
        ]
        const refusals = stderr.split('\n').filter((line) => line.includes('a data component'))
        expect(refusals, stderr).toHaveLength(4)
        for (const placement of placements) {
          expect(refusals.map((line) => line.trim())).toContain(
            `${placement} a data component (\`list\`): a card draws only components bound to its record. Place the \`list\` on the page instead.`
          )
        }
        const titlesOnly = await validateConfig({
          ...showroom,
          pages: [
            boardCardApp([pieceTitle], []).pages[0],
            galleryCardApp([pieceTitle], []).pages[0],
          ],
        })
        expect(titlesOnly.exitCode, titlesOnly.stderr).toBe(0)
      })

      await test.step('APP-COMPONENTS-PLACEMENT-REGRESSION-3: Setup: restart with member pages whose address options sit at the top level', async () => {
        await startServerWithSchema(memberProfileApp, { freshDatabase: true })
        await executeQuery([
          `INSERT INTO members (id, slug, website, portrait) VALUES
            (1, 'ada', 'https://ada.example/', 'https://ada.example/portrait.avif'),
            (2, 'eve', 'data:text/html,<p>Opening hours</p>', 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>'),
            (3, 'margot', 'javascript:showHours()', 'javascript:showPortrait()')`,
        ])
      })

      await test.step('APP-COMPONENTS-PLACEMENT-037: on a collection page, top-level badge, marker and attachment addresses take the record’s value', async () => {
        await page.goto('/profiles/ada')
        await expect(page.locator('h1')).toHaveText('ada')
        await expect(page.getByTestId('prop-site')).toHaveAttribute('href', 'https://ada.example/')
        await expect(page.locator('[href="https://ada.example/"]')).toHaveCount(4)
        await expect(page.locator('[src="https://ada.example/portrait.avif"]')).toHaveCount(1)
        await expect(page.locator('[href*="$record"], [src*="$record"]')).toHaveCount(0)
      })

      await test.step('APP-COMPONENTS-PLACEMENT-038: a record value the address rule refuses leaves a top-level link or image out, and the component is still drawn', async () => {
        for (const slug of ['eve', 'margot']) {
          await page.goto(`/profiles/${slug}`)
          await expect(page.locator('h1')).toHaveText(slug)
          await expect(page.getByTestId('badge-site')).toContainText('Studio site')
          await expect(page.getByTestId('marker-site')).toContainText('Studio map')
          await expect(page.getByTestId('attachment-portrait')).toContainText('Portrait')
          await expect(
            page.locator(
              '[href^="data:"], [src^="data:"], [href^="javascript:"], [src^="javascript:"], [href*="$record"], [src*="$record"]'
            )
          ).toHaveCount(0)
        }
      })
    }
  )
})

// ─────────────────────────────────────────────────────────────────────────────
// $currentUser and formRef through a reference (APP-COMPONENTS-PLACEMENT-004..006)
//
// References are expanded before the pass that resolves `$currentUser` filters, before `formRef`
// expansion and before the embedded-form access check, so each sees one tree whatever the
// placement. Every block `sovrium library add` installs reaches a page as a reference.
//
// These are guards: a pass that ran before expansion is caught here.
// ─────────────────────────────────────────────────────────────────────────────

const MINE = [{ field: 'owner', operator: 'eq', value: '$currentUser.id' }] as const

/** A "my tasks" list, the way a block declares it. */
const myTaskList = (id: string) =>
  ({
    type: 'list',
    props: { id },
    dataSource: { table: 'tasks', filter: MINE },
    listDisplay: { itemTemplate: { title: '$record.title' } },
  }) as const

const teamWorkApp = {
  name: 'team-work',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'tasks',
      permissions: FULL_ACCESS,
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        { id: 2, name: 'owner', type: 'user' },
      ],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'new-task',
      title: 'New task',
      access: { require: ['admin'] },
      submitTo: { table: 'tasks' },
      fields: [{ kind: 'table-field', column: 'title', label: 'Task', required: true }],
    },
  ],
  components: [
    { name: 'my-tasks-block', ...myTaskList('referenced-tasks') },
    {
      name: 'new-task-block',
      type: 'container',
      children: [
        {
          type: 'button',
          props: {
            id: 'open-new-task-btn',
            label: 'New task',
            interactions: { click: { modal: 'new-task-dialog' } },
          },
        },
        {
          type: 'dialog',
          props: { id: 'new-task-dialog', title: 'New task' },
          formRef: 'new-task',
        },
      ],
    },
  ],
  pages: [
    {
      name: 'my-work',
      path: '/my-work',
      meta: { lang: 'en-US', title: 'My work', description: 'The tasks I own' },
      components: [myTaskList('inline-tasks'), { component: 'my-tasks-block' }],
    },
    {
      name: 'backlog',
      path: '/backlog',
      meta: { lang: 'en-US', title: 'Backlog', description: 'Every task' },
      components: [
        { type: 'text', element: 'h1', content: 'Backlog' },
        { component: 'new-task-block' },
      ],
    },
  ],
} as const

const TEAM_PASSWORD = 'Fernhill-Demo-Password-2026'

test.describe('US-PAGES-PAGE-COMPONENTS-005: $currentUser and formRef through a reference', () => {
  test(
    'APP-COMPONENTS-PLACEMENT-004: a data component placed through a reference shows only the rows of the signed-in user',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, signUp, signIn }) => {
      // GIVEN: Camille owns two tasks and Jonas one; the "my tasks" list is on
      // the page twice — inline, and through the `my-tasks-block` reference
      await startServerWithSchema(teamWorkApp)
      const camille = await signUp({
        email: 'camille.roux@fernhill.example',
        password: TEAM_PASSWORD,
        name: 'Camille Roux',
      })
      const jonas = await signUp({
        email: 'jonas.weber@fernhill.example',
        password: TEAM_PASSWORD,
        name: 'Jonas Weber',
      })
      await executeQuery([
        `INSERT INTO tasks (title, owner) VALUES ('Draft the renewal proposal', '${camille.user.id}')`,
        `INSERT INTO tasks (title, owner) VALUES ('Call Harbor about the SLA', '${camille.user.id}')`,
        `INSERT INTO tasks (title, owner) VALUES ('Hand over the runbook', '${jonas.user.id}')`,
      ])
      await page.context().clearCookies()
      await signIn({ email: 'camille.roux@fernhill.example', password: TEAM_PASSWORD })

      // WHEN: Camille opens her page
      await page.goto('/my-work')

      // THEN (control): the inline list shows her two tasks
      await waitForIslandReady(page, '#inline-tasks')
      await expect(page.locator('#inline-tasks [data-list-item]')).toHaveCount(2)

      // THEN: the referenced list shows the same two, and not Jonas's
      await waitForIslandReady(page, '#referenced-tasks')
      const referenced = page.locator('#referenced-tasks')
      await expect(referenced.locator('[data-list-item]')).toHaveCount(2)
      await expect(referenced).toContainText('Draft the renewal proposal')
      await expect(referenced).not.toContainText('Hand over the runbook')
    }
  )

  test(
    'APP-COMPONENTS-PLACEMENT-005: a create dialog placed through a reference opens on the fields of the form it names',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the backlog page, whose "New task" dialog reaches it through the
      // `new-task-block` reference; an admin, whom the form admits
      await startServerWithSchema(teamWorkApp)
      await createAuthenticatedAdmin({ email: 'lea.martin@fernhill.example' })

      // WHEN: she opens the dialog
      await page.goto('/backlog')
      await page.locator('#open-new-task-btn').click()
      const dialog = page.getByRole('dialog')
      await expect(dialog).toBeVisible()

      // THEN: the referenced form is there, with its field and its submit
      await expect(dialog.getByLabel('Task')).toBeVisible()
      await expect(dialog.locator('button[type="submit"]')).toBeVisible()
    }
  )

  test(
    'APP-COMPONENTS-PLACEMENT-006: a page whose referenced dialog embeds a form the caller may not use answers 404',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedUser,
      signOut,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: the backlog page, whose referenced dialog embeds the admin-only
      // "New task" form
      await startServerWithSchema(teamWorkApp)

      // THEN (control): an admin is served the page
      await createAuthenticatedAdmin({ email: 'lea.martin@fernhill.example' })
      const allowed = await page.request.get('/backlog')
      expect(allowed.status()).toBe(200)
      await signOut()

      // WHEN: a member, whom the form refuses, asks for it
      await createAuthenticatedUser({ email: 'jonas.weber@fernhill.example', name: 'Jonas Weber' })
      const denied = await page.request.get('/backlog')

      // THEN: 404 — the same answer a bare embedded form gives him, so the
      // form's existence cannot be read from whether the page renders
      expect(denied.status()).toBe(404)
    }
  )
})

// ─────────────────────────────────────────────────────────────────────────────
// Named slots (APP-COMPONENTS-PLACEMENT-007..013)
//
// Six component types hold components beside `children`, in named slots read
// from one table (`componentSlotsOf`): a card's `action` and `footer`, an
// item's `media`, `header`, `actions` and `footer`, a dialog's and a sheet's
// `footer`, a message's `header` and `footer`, a sidebar's `header` and
// `footer`. A component placed in a slot behaves exactly as the same component
// placed in `children`: a template is expanded with its `vars`, a record value
// reaching text is drawn as text, and a `visibility` gate withholds it from the
// HTML of every reader it excludes.
//
// `-013` is derived from the slot table itself, so a slot added to a type later
// is covered without editing this file, and a new slot-holding TYPE fails it
// until a host is written for it below.
//
// `-009` is the guard for the single slots.
// ─────────────────────────────────────────────────────────────────────────────

/** A remark a member typed into the studio's notes, which happens to read like markup. */
const MARKUP_REMARK = '<mark data-planted="remark">Glaze checked</mark>'

/** The record placed in every slot below: one studio note. */
const ONE_NOTE = [
  `INSERT INTO notes (title, remark) VALUES ('Order 1042, stoneware bowls', '${MARKUP_REMARK}')`,
]

/** The remark as a template, placed by every slot through its `remark` var. */
const REMARK_TEMPLATE = { name: 'note-remark', type: 'badge', content: '$remark' } as const

const remarkByRef = { $ref: 'note-remark', vars: { remark: '$record.remark' } } as const
const remarkByName = { component: 'note-remark', vars: { remark: '$record.remark' } } as const

/**
 * The studio's notes page: each note drawn as a card, an item and a message,
 * with the remark placed in `children` (the control) and in the slots.
 */
const studioNotesApp = {
  name: 'atelier-gres-notes',
  tables: [
    {
      id: 1,
      name: 'notes',
      permissions: FULL_ACCESS,
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'remark', type: 'long-text' },
      ],
    },
  ],
  components: [REMARK_TEMPLATE],
  pages: [
    {
      name: 'notes',
      path: '/notes',
      meta: { lang: 'en-US', title: 'Studio notes', description: 'Notes on open orders' },
      components: [
        {
          type: 'container',
          dataSource: { table: 'notes' },
          children: [
            {
              type: 'card',
              props: { 'data-testid': 'note-card' },
              children: [{ type: 'text', content: '$record.title' }, remarkByRef],
              footer: [remarkByRef],
              action: { type: 'badge', content: '$record.remark' },
            },
            {
              type: 'item',
              props: { 'data-testid': 'note-item' },
              children: [{ type: 'text', content: '$record.title' }],
              header: [remarkByName],
              media: { type: 'badge', content: '$record.remark' },
            },
            {
              type: 'message',
              author: 'Studio',
              props: { 'data-testid': 'note-message' },
              children: [{ type: 'bubble', content: '$record.title' }],
              footer: [remarkByName],
            },
          ],
        },
      ],
    },
  ],
} as const

/** The slot `slot` of the host whose test id is `testId`. */
const slotOf = (page: Page, testId: string, slot: string) =>
  page.getByTestId(testId).locator(`[data-slot="${slot}"]`)

/** Every marker of `markers` the HTML of `path`, fetched by the current session, contains. */
const markersServed = async (
  page: Page,
  path: string,
  markers: readonly string[]
): Promise<readonly string[]> => {
  const response = await page.request.get(path)
  expect(response.status()).toBe(200)
  const html = await response.text()
  return markers.filter((marker) => html.includes(marker))
}

/** Text only an admin may read: a template gated on the role, and an inline node. */
const MARGIN_NOTE = 'Margin on order 1042: 38 percent'
const SUPPLIER_COST = 'Supplier cost for order 1042: 412 EUR'
/** Text only a caller who may administer accounts may read. */
const REASSIGN_TOOLS = 'Reassign the studio accounts'
const ACCOUNT_AUDIT = 'Account audit trail for the studio'

/**
 * The order desk: a role-gated template in a card footer and a role-gated
 * inline node in an item header (`/orders`), and the same two shapes gated on
 * the caller's capability (`/team`).
 */
const orderDeskApp = {
  name: 'atelier-gres-orders',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  components: [
    { name: 'margin-note', type: 'text', content: MARGIN_NOTE, visibility: { roles: ['admin'] } },
    {
      name: 'account-tools',
      type: 'text',
      content: REASSIGN_TOOLS,
      visibility: { capability: 'administer-accounts' },
    },
  ],
  pages: [
    {
      name: 'orders',
      path: '/orders',
      meta: { lang: 'en-US', title: 'Orders', description: 'Open orders' },
      components: [
        {
          type: 'card',
          props: { 'data-testid': 'order-card' },
          children: [{ type: 'text', content: 'Order 1042, stoneware bowls' }],
          footer: [{ component: 'margin-note' }],
        },
        {
          type: 'item',
          props: { 'data-testid': 'order-item' },
          children: [{ type: 'text', content: 'Order 1042, kiln slot booked' }],
          header: [{ type: 'text', content: SUPPLIER_COST, visibility: { roles: ['admin'] } }],
        },
      ],
    },
    {
      name: 'team',
      path: '/team',
      meta: { lang: 'en-US', title: 'Team', description: 'The studio team' },
      components: [
        {
          type: 'card',
          props: { 'data-testid': 'team-card' },
          children: [{ type: 'text', content: 'Four potters, two glazers' }],
          footer: [{ component: 'account-tools' }],
        },
        {
          type: 'item',
          props: { 'data-testid': 'team-item' },
          children: [{ type: 'text', content: 'Léa Moreau, studio lead' }],
          header: [
            {
              type: 'text',
              content: ACCOUNT_AUDIT,
              visibility: { capability: 'administer-accounts' },
            },
          ],
        },
      ],
    },
  ],
} as const

/**
 * Asserts that `markers` on `path` reach an admin and nobody else: the admin
 * first (the positive control, so an empty page cannot pass), then a signed-in
 * member, then a signed-out visitor.
 */
const expectServedToAdminsOnly = async (
  page: Page,
  path: string,
  markers: readonly string[],
  sessions: {
    readonly asAdmin: () => Promise<unknown>
    readonly asMember: () => Promise<unknown>
    readonly signOut: () => Promise<void>
  }
): Promise<void> => {
  await sessions.asAdmin()
  expect(await markersServed(page, path, markers)).toEqual(markers)
  await sessions.signOut()
  await sessions.asMember()
  expect(await markersServed(page, path, markers)).toEqual([])
  await sessions.signOut()
  await page.context().clearCookies()
  expect(await markersServed(page, path, markers)).toEqual([])
}

// ─── The slot census (-013) ─────────────────────────────────────────────────

/** Every component type name, read from the schema's own union of type literals. */
const ALL_COMPONENT_TYPES: readonly string[] = (
  ComponentTypeSchema as unknown as { readonly members: readonly { readonly literal: string }[] }
).members.map((member) => member.literal)

/**
 * A minimal host of each slot-holding type, its slots filled by `slots`. A type
 * the slot table gains later has no host here, and `-013` fails naming it.
 */
const SLOT_HOSTS: Readonly<
  Record<string, (slots: Readonly<Record<string, unknown>>) => Readonly<Record<string, unknown>>>
> = {
  card: (slots) => ({ type: 'card', children: [{ type: 'text', content: 'Card body' }], ...slots }),
  item: (slots) => ({ type: 'item', children: [{ type: 'text', content: 'Item body' }], ...slots }),
  message: (slots) => ({
    type: 'message',
    author: 'Studio',
    children: [{ type: 'bubble', content: 'Message body' }],
    ...slots,
  }),
  sidebar: (slots) => ({
    type: 'sidebar',
    groups: [{ label: 'Studio', items: [{ label: 'Orders', href: '/orders' }] }],
    ...slots,
  }),
  dialog: (slots) => ({
    type: 'dialog',
    props: { id: 'census-dialog' },
    title: 'Rename the order',
    children: [{ type: 'text', content: 'Dialog body' }],
    ...slots,
  }),
  sheet: (slots) => ({
    type: 'sheet',
    props: { id: 'census-sheet' },
    title: 'Order details',
    children: [{ type: 'text', content: 'Sheet body' }],
    ...slots,
  }),
}

/** One declared slot, and the admin-only text placed in it. */
interface SlotCase {
  readonly type: string
  readonly slot: string
  readonly inlineMarker: string
  /** Undefined for a single-component slot, which takes no template reference. */
  readonly templateMarker: string | undefined
}

const SLOT_CASES: readonly SlotCase[] = ALL_COMPONENT_TYPES.flatMap((type) =>
  componentSlotsOf(type).map((slot) => ({
    type,
    slot,
    inlineMarker: `Admins only: ${type}.${slot} written inline`,
    templateMarker: isSingleComponentSlot(type, slot)
      ? undefined
      : `Admins only: ${type}.${slot} placed as a template`,
  }))
)

const censusTemplateName = (slotCase: SlotCase) => `census-${slotCase.type}-${slotCase.slot}`

/** One page holding every slot of every type, each filled with admin-only text. */
const slotCensusApp = {
  name: 'atelier-gres-slot-census',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  components: SLOT_CASES.flatMap((slotCase) =>
    slotCase.templateMarker === undefined
      ? []
      : [
          {
            name: censusTemplateName(slotCase),
            type: 'text',
            content: slotCase.templateMarker,
            visibility: { roles: ['admin'] },
          },
        ]
  ),
  pages: [
    {
      name: 'census',
      path: '/census',
      meta: { lang: 'en-US', title: 'Slot census', description: 'Every slot of every type' },
      components: SLOT_CASES.flatMap((slotCase) => {
        const host = SLOT_HOSTS[slotCase.type]
        if (host === undefined) return []
        const inline = {
          type: 'text',
          content: slotCase.inlineMarker,
          visibility: { roles: ['admin'] },
        }
        return [
          host({
            [slotCase.slot]:
              slotCase.templateMarker === undefined
                ? inline
                : [inline, { component: censusTemplateName(slotCase) }],
          }),
        ]
      }),
    },
  ],
} as unknown as AppEncoded

test.describe('US-PAGES-PAGE-COMPONENTS-005: a component placed in a named slot', () => {
  test(
    'APP-COMPONENTS-PLACEMENT-007: a template placed in a card footer shows a record value passed through its vars as text',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the studio's notes page, and one note whose remark reads like markup
      await startServerWithSchema(studioNotesApp)
      await executeQuery([...ONE_NOTE])

      // WHEN: the notes page is opened
      await page.goto('/notes')

      // THEN (control): the template placed in the card's children shows the
      // remark as the text it is
      await expect(slotOf(page, 'note-card', 'card-content')).toContainText(MARKUP_REMARK)

      // THEN: the same template placed in the card's footer shows the same text
      await expect(slotOf(page, 'note-card', 'card-footer')).toContainText(MARKUP_REMARK)

      // THEN: no element was built from the remark anywhere on the page
      await expect(page.locator('[data-planted]')).toHaveCount(0)
    }
  )

  test(
    'APP-COMPONENTS-PLACEMENT-008: a template placed in an item header and a message footer shows a record value passed through its vars as text',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the studio's notes page, and one note whose remark reads like markup
      await startServerWithSchema(studioNotesApp)
      await executeQuery([...ONE_NOTE])

      // WHEN: the notes page is opened
      await page.goto('/notes')

      // THEN: the remark template placed by name in the item's header and in
      // the message's footer shows the remark as text in both
      await expect(slotOf(page, 'note-item', 'item-header')).toContainText(MARKUP_REMARK)
      await expect(slotOf(page, 'note-message', 'message-footer')).toContainText(MARKUP_REMARK)

      // THEN: no element was built from the remark anywhere on the page
      await expect(page.locator('[data-planted]')).toHaveCount(0)
    }
  )

  test(
    'APP-COMPONENTS-PLACEMENT-009: a component in a single-component slot shows a record value as text',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the studio's notes page, whose card action and item media each
      // hold one badge reading the note's remark
      await startServerWithSchema(studioNotesApp)
      await executeQuery([...ONE_NOTE])

      // WHEN: the notes page is opened
      await page.goto('/notes')

      // THEN: both single slots show the remark as text
      await expect(slotOf(page, 'note-card', 'card-action')).toContainText(MARKUP_REMARK)
      await expect(slotOf(page, 'note-item', 'item-media')).toContainText(MARKUP_REMARK)
      await expect(
        page.getByTestId('note-card').locator('[data-slot="card-action"] [data-planted]')
      ).toHaveCount(0)
      await expect(
        page.getByTestId('note-item').locator('[data-slot="item-media"] [data-planted]')
      ).toHaveCount(0)
    }
  )

  test(
    'APP-COMPONENTS-PLACEMENT-010: a template gated on a role and placed in a card footer reaches only the readers that role admits',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signOut,
    }) => {
      // GIVEN: the order desk, whose card footer places the admin-only
      // margin note template
      await startServerWithSchema(orderDeskApp)

      // WHEN: an admin, a member and a signed-out visitor each ask for /orders
      // THEN: the margin note is in the admin's HTML, and in nobody else's
      await expectServedToAdminsOnly(page, '/orders', [MARGIN_NOTE], {
        asAdmin: () => createAuthenticatedAdmin({ email: 'lea.moreau@atelier-gres.example' }),
        asMember: () =>
          createAuthenticatedUser({
            email: 'jonas.weber@atelier-gres.example',
            name: 'Jonas Weber',
          }),
        signOut,
      })
    }
  )

  test(
    'APP-COMPONENTS-PLACEMENT-011: a component gated on a role and written inline in an item header reaches only the readers that role admits',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signOut,
    }) => {
      // GIVEN: the order desk, whose item header holds the admin-only supplier cost
      await startServerWithSchema(orderDeskApp)

      // WHEN: an admin, a member and a signed-out visitor each ask for /orders
      // THEN: the supplier cost is in the admin's HTML, and in nobody else's
      await expectServedToAdminsOnly(page, '/orders', [SUPPLIER_COST], {
        asAdmin: () => createAuthenticatedAdmin({ email: 'lea.moreau@atelier-gres.example' }),
        asMember: () =>
          createAuthenticatedUser({
            email: 'jonas.weber@atelier-gres.example',
            name: 'Jonas Weber',
          }),
        signOut,
      })
    }
  )

  test(
    'APP-COMPONENTS-PLACEMENT-012: a component gated on what the caller may do reaches only the callers who may, in a card footer and in an item header',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signOut,
    }) => {
      // GIVEN: the team page, whose card footer places the account tools
      // template and whose item header holds the account audit line, both
      // reserved to a caller who may administer accounts
      await startServerWithSchema(orderDeskApp)

      // WHEN: an admin, a member and a signed-out visitor each ask for /team
      // THEN: both lines are in the admin's HTML, and in nobody else's
      await expectServedToAdminsOnly(page, '/team', [REASSIGN_TOOLS, ACCOUNT_AUDIT], {
        asAdmin: () => createAuthenticatedAdmin({ email: 'lea.moreau@atelier-gres.example' }),
        asMember: () =>
          createAuthenticatedUser({
            email: 'jonas.weber@atelier-gres.example',
            name: 'Jonas Weber',
          }),
        signOut,
      })
    }
  )

  test(
    'APP-COMPONENTS-PLACEMENT-013: every declared slot of every component type withholds a gated component from the readers its gate excludes',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, signOut }) => {
      // GIVEN: one page holding a host of every slot-holding type, each slot
      // filled with admin-only text written inline and, where the slot takes a
      // list, placed as a template too. The slots come from the slot table.
      expect(
        SLOT_CASES.map((slotCase) => slotCase.type).filter((type) => SLOT_HOSTS[type] === undefined)
      ).toEqual([])
      expect(SLOT_CASES.length).toBeGreaterThanOrEqual(12)
      const markers = SLOT_CASES.flatMap((slotCase) =>
        slotCase.templateMarker === undefined
          ? [slotCase.inlineMarker]
          : [slotCase.inlineMarker, slotCase.templateMarker]
      )
      await startServerWithSchema(slotCensusApp)

      // WHEN: an admin asks for the page
      await createAuthenticatedAdmin({ email: 'lea.moreau@atelier-gres.example' })

      // THEN (control): every marker is in the admin's HTML, so each host draws its slots
      expect(await markersServed(page, '/census', markers)).toEqual(markers)

      // WHEN: a signed-out visitor asks for the same page
      await signOut()
      await page.context().clearCookies()

      // THEN: no slot of any type serves its admin-only text
      expect(await markersServed(page, '/census', markers)).toEqual([])
    }
  )
})

// ─────────────────────────────────────────────────────────────────────────────
// Card templates and specimens (APP-COMPONENTS-PLACEMENT-014..017)
//
// A gallery's card (`galleryCard.children`, `galleryCard.hoverOverlay.children`),
// a board's card (`card.children`) and a specimen's `component` place
// components as `children` does. Every gate the page judges for the reader
// asking is judged on the server, so a withheld component is in neither the
// HTML nor the properties the gallery or the board is drawn from. Only
// `visibility.record` is judged per card, against the card's own record.
//
// Each criterion asserts the admin first (the positive control: the text is
// on the page and in the card template), then a member, then a signed-out
// visitor.
// ─────────────────────────────────────────────────────────────────────────────

/** Studio notes a card template reserves to admins. */
const GLAZE_COST = 'Glaze cost per bowl: 3.10 EUR'
const KILN_BOOKING = 'Kiln slot booked by the studio lead'
const TRADE_BUYER = 'Reserved for Galerie Lumen, fourteen pieces'
/** Studio tools a card template reserves to callers who may administer accounts. */
const PRICE_LIST_TOOLS = 'Edit the trade price list'
const GLAZER_TOOLS = 'Reassign this batch to another glazer'
/** A note on a specimen, reserved to admins. */
const SPECIMEN_NOTE = 'Studio note: this badge shows the trade price'

const ADMINS_ONLY = { roles: ['admin'] } as const
const ACCOUNT_ADMINS = { capability: 'administer-accounts' } as const

/** The pieces the showroom draws as gallery cards and board cards. */
const TWO_PIECES = [
  `INSERT INTO pieces (title, stage) VALUES ('Stoneware bowl, ash glaze', 'Glazed')`,
  `INSERT INTO pieces (title, stage) VALUES ('Porcelain cup, celadon', 'Fired')`,
]

/**
 * The studio's showroom: a gallery whose card body and hover overlay hold an
 * admin-only line (`/showroom`), a board whose card holds one (`/kiln-board`),
 * the same two components gated on a capability (`/studio-tools`), and a
 * specimen drawing a badge beside an admin-only note (`/swatches`).
 */
const showroomApp = {
  name: 'atelier-gres-showroom',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'pieces',
      permissions: FULL_ACCESS,
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        { id: 2, name: 'stage', type: 'single-select', options: ['Thrown', 'Glazed', 'Fired'] },
      ],
    },
  ],
  pages: [
    {
      name: 'showroom',
      path: '/showroom',
      meta: { lang: 'en-US', title: 'Showroom', description: 'The pieces on show' },
      components: [
        {
          type: 'gallery',
          dataSource: { table: 'pieces' },
          galleryCard: {
            children: [
              { type: 'text', element: 'h3', content: '$record.title' },
              { type: 'text', content: GLAZE_COST, visibility: ADMINS_ONLY },
            ],
            hoverOverlay: {
              children: [{ type: 'text', content: KILN_BOOKING, visibility: ADMINS_ONLY }],
            },
          },
        },
      ],
    },
    {
      name: 'kiln-board',
      path: '/kiln-board',
      meta: { lang: 'en-US', title: 'Kiln board', description: 'Pieces by stage' },
      components: [
        {
          type: 'kanban',
          dataSource: { table: 'pieces' },
          kanbanGroupBy: { field: 'stage' },
          card: {
            children: [
              { type: 'text', element: 'h3', content: '$record.title' },
              { type: 'text', content: TRADE_BUYER, visibility: ADMINS_ONLY },
            ],
          },
        },
      ],
    },
    {
      name: 'studio-tools',
      path: '/studio-tools',
      meta: { lang: 'en-US', title: 'Studio tools', description: 'Pieces and their tools' },
      components: [
        {
          type: 'gallery',
          dataSource: { table: 'pieces' },
          galleryCard: {
            children: [
              { type: 'text', element: 'h3', content: '$record.title' },
              { type: 'text', content: PRICE_LIST_TOOLS, visibility: ACCOUNT_ADMINS },
            ],
          },
        },
        {
          type: 'kanban',
          dataSource: { table: 'pieces' },
          kanbanGroupBy: { field: 'stage' },
          card: {
            children: [
              { type: 'text', element: 'h3', content: '$record.title' },
              { type: 'text', content: GLAZER_TOOLS, visibility: ACCOUNT_ADMINS },
            ],
          },
        },
      ],
    },
    {
      name: 'swatches',
      path: '/swatches',
      meta: { lang: 'en-US', title: 'Swatches', description: 'The badges the studio uses' },
      components: [
        {
          type: 'specimen',
          showSnippet: true,
          props: { 'data-testid': 'price-badge-specimen' },
          component: {
            type: 'container',
            children: [
              { type: 'badge', content: 'Trade price' },
              { type: 'text', content: SPECIMEN_NOTE, visibility: ADMINS_ONLY },
            ],
          },
        },
      ],
    },
  ],
} as const

/** The properties every island named `island` on `path` is served with, for the current session. */
const islandPropsServed = async (page: Page, path: string, island: string): Promise<string> => {
  const response = await page.request.get(path)
  expect(response.status()).toBe(200)
  const html = await response.text()
  const props = [
    ...html.matchAll(new RegExp(`data-island="${island}"[^>]*?data-island-props="([^"]*)"`, 'g')),
  ].map((match) => match[1] ?? '')
  expect(props.length, `a ${island} island on ${path}`).toBeGreaterThan(0)
  return props.join('\n')
}

/** Every marker of `markers` the properties of the `island` islands of `path` carry. */
const markersInIslandProps = async (
  page: Page,
  path: string,
  island: string,
  markers: readonly string[]
): Promise<readonly string[]> => {
  const props = await islandPropsServed(page, path, island)
  return markers.filter((marker) => props.includes(marker))
}

/**
 * Asserts that each island's `markers` on `path` reach an admin and nobody
 * else, in the served HTML and in the island's own properties: the admin first
 * (the positive control), then a member, then a signed-out visitor.
 */
const expectCardTemplateServedToAdminsOnly = async (
  page: Page,
  path: string,
  islands: Readonly<Record<string, readonly string[]>>,
  sessions: {
    readonly asAdmin: () => Promise<unknown>
    readonly asMember: () => Promise<unknown>
    readonly signOut: () => Promise<void>
  }
): Promise<void> => {
  const allMarkers = Object.values(islands).flat()
  const expectServed = async (admitted: boolean) => {
    expect(await markersServed(page, path, allMarkers)).toEqual(admitted ? allMarkers : [])
    for (const [island, markers] of Object.entries(islands)) {
      expect(await markersInIslandProps(page, path, island, markers)).toEqual(
        admitted ? markers : []
      )
    }
  }
  await sessions.asAdmin()
  await expectServed(true)
  await sessions.signOut()
  await sessions.asMember()
  await expectServed(false)
  await sessions.signOut()
  await page.context().clearCookies()
  await expectServed(false)
}

test.describe('US-PAGES-PAGE-COMPONENTS-005: a component placed in a card template or a specimen', () => {
  test(
    "APP-COMPONENTS-PLACEMENT-014: a component gated on a role in a gallery card, in its body or its hover overlay, reaches only the readers that role admits, in the HTML and in the gallery's properties",
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signOut,
    }) => {
      // GIVEN: the showroom gallery, whose card body holds the admin-only glaze
      // cost and whose hover overlay holds the admin-only kiln booking
      await startServerWithSchema(showroomApp)
      await executeQuery([...TWO_PIECES])

      // WHEN: an admin, a member and a signed-out visitor each ask for /showroom
      // THEN: both lines are in the admin's page and gallery properties, and in
      // nobody else's
      await expectCardTemplateServedToAdminsOnly(
        page,
        '/showroom',
        { gallery: [GLAZE_COST, KILN_BOOKING] },
        {
          asAdmin: () => createAuthenticatedAdmin({ email: 'lea.moreau@atelier-gres.example' }),
          asMember: () =>
            createAuthenticatedUser({
              email: 'jonas.weber@atelier-gres.example',
              name: 'Jonas Weber',
            }),
          signOut,
        }
      )
    }
  )

  test(
    "APP-COMPONENTS-PLACEMENT-015: a component gated on a role in a board card reaches only the readers that role admits, in the HTML and in the board's properties",
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signOut,
    }) => {
      // GIVEN: the kiln board, whose card names the trade buyer a piece is
      // reserved for, to admins only
      await startServerWithSchema(showroomApp)
      await executeQuery([...TWO_PIECES])

      // WHEN: an admin, a member and a signed-out visitor each ask for /kiln-board
      // THEN: the buyer line is in the admin's page and board properties, and
      // in nobody else's
      await expectCardTemplateServedToAdminsOnly(
        page,
        '/kiln-board',
        { kanban: [TRADE_BUYER] },
        {
          asAdmin: () => createAuthenticatedAdmin({ email: 'lea.moreau@atelier-gres.example' }),
          asMember: () =>
            createAuthenticatedUser({
              email: 'jonas.weber@atelier-gres.example',
              name: 'Jonas Weber',
            }),
          signOut,
        }
      )
    }
  )

  test(
    'APP-COMPONENTS-PLACEMENT-016: a component gated on what the caller may do in a gallery card and in a board card reaches only the callers who may',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signOut,
    }) => {
      // GIVEN: the studio tools page, whose gallery card and board card each
      // hold a tool reserved to a caller who may administer accounts
      await startServerWithSchema(showroomApp)
      await executeQuery([...TWO_PIECES])

      // WHEN: an admin, a member and a signed-out visitor each ask for /studio-tools
      // THEN: each tool is in the admin's page and in its island's properties,
      // and in nobody else's
      await expectCardTemplateServedToAdminsOnly(
        page,
        '/studio-tools',
        { gallery: [PRICE_LIST_TOOLS], kanban: [GLAZER_TOOLS] },
        {
          asAdmin: () => createAuthenticatedAdmin({ email: 'lea.moreau@atelier-gres.example' }),
          asMember: () =>
            createAuthenticatedUser({
              email: 'jonas.weber@atelier-gres.example',
              name: 'Jonas Weber',
            }),
          signOut,
        }
      )
    }
  )

  test(
    'APP-COMPONENTS-PLACEMENT-017: a component gated on a role inside a specimen is left out of the drawing and of the printed configuration for every reader the role excludes',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signOut,
    }) => {
      // GIVEN: the swatches page, whose specimen draws the trade price badge
      // beside an admin-only studio note, and prints its configuration
      await startServerWithSchema(showroomApp)
      const occurrences = async () =>
        (await (await page.request.get('/swatches')).text()).split(SPECIMEN_NOTE).length - 1

      // WHEN: an admin asks for /swatches
      await createAuthenticatedAdmin({ email: 'lea.moreau@atelier-gres.example' })

      // THEN (control): the note is drawn and printed in the configuration
      await page.goto('/swatches')
      const specimen = page.getByTestId('price-badge-specimen')
      await expect(specimen.locator('[data-specimen-stage]')).toContainText(SPECIMEN_NOTE)
      await expect(specimen.locator('[data-design-config]')).toContainText(SPECIMEN_NOTE)
      expect(await occurrences()).toBeGreaterThanOrEqual(2)

      // WHEN: a member asks for the same page
      await signOut()
      await createAuthenticatedUser({
        email: 'jonas.weber@atelier-gres.example',
        name: 'Jonas Weber',
      })

      // THEN: the badge is still drawn, and the note is in neither the drawing
      // nor the printed configuration
      await page.goto('/swatches')
      await expect(specimen.locator('[data-specimen-stage]')).toContainText('Trade price')
      expect(await occurrences()).toBe(0)

      // WHEN: a signed-out visitor asks for it
      await signOut()
      await page.context().clearCookies()

      // THEN: the note is absent there too
      expect(await occurrences()).toBe(0)
    }
  )
})

// ─────────────────────────────────────────────────────────────────────────────
// Data components in slots (APP-COMPONENTS-PLACEMENT-018..020, 022)
//
// A data component placed in a named slot reads its data for the caller
// exactly as the same component among children: a reader the table refuses is
// served no field list, no select option and no row; a filter on the current
// user reads the signed-in reader; a record drawer in a slot or a breakpoint
// draws no related section of a table the reader may not read. `-018` … `-020` are guards. `-022`
// pins a list's option labels: drawn from the fields its reader may read, among children and in a
// slot alike, and absent for a reader the table refuses.
// ─────────────────────────────────────────────────────────────────────────────

const SIGNED_IN_ONLY = {
  read: 'authenticated',
  create: 'authenticated',
  update: 'authenticated',
  delete: 'authenticated',
} as const

/** What the trade buyers table holds, and its field list: none of it is for a signed-out visitor. */
const TRADE_BAND = 'Trade band A'
const TRADE_LEDGER_MARKERS = [TRADE_BAND, 'Trade band B', 'price_band', 'Galerie Lumen'] as const
/** The related section a studio drawer draws over the trade buyers table. */
const RELATED_BUYERS = 'Trade buyers of this studio'
const RELATED_MARKERS = [RELATED_BUYERS, 'Buyer price band', TRADE_BAND] as const

const STUDIO_AND_BUYER = [
  `INSERT INTO studios (id, name) VALUES (1, 'Atelier Grès, Lyon')`,
  `INSERT INTO buyers (buyer_name, price_band, studio) VALUES ('Galerie Lumen', '${TRADE_BAND}', 1)`,
]

/** The table, figure and gallery bound to the trade buyers table. */
const tradeDataComponents = [
  {
    type: 'table',
    dataSource: { table: 'buyers' },
    columns: [
      { field: 'buyer_name', label: 'Buyer' },
      { field: 'price_band', label: 'Band' },
    ],
  },
  { type: 'kpi', dataSource: { table: 'buyers' }, kpiAggregate: { function: 'count' } },
  {
    type: 'gallery',
    dataSource: { table: 'buyers' },
    galleryCard: { children: [{ type: 'text', content: 'Trade buyer' }] },
  },
] as const

/** A list of the trade buyers, its title written by the author. */
const tradeBuyerList = (id: string) =>
  ({
    type: 'list',
    props: { id },
    dataSource: { table: 'buyers' },
    listDisplay: { itemTemplate: { title: 'Trade buyer' } },
  }) as const

/** A studio drawer whose related section lists the studio's trade buyers. */
const studioDrawer = (id: string) =>
  ({
    type: 'sheet',
    id,
    props: { title: 'Studio' },
    dataSource: { table: 'studios' },
    recordFields: [{ name: 'name', type: 'single-line-text', label: 'Studio' }],
    related: [
      {
        label: RELATED_BUYERS,
        table: 'buyers',
        field: 'studio',
        columns: [
          { field: 'buyer_name', label: 'Buyer' },
          { field: 'price_band', label: 'Buyer price band' },
        ],
      },
    ],
  }) as const

/** A "my firings" table, read for the signed-in reader. */
const myFiringsTable = (id: string) =>
  ({
    type: 'table',
    props: { id },
    dataSource: {
      table: 'firings',
      filter: [{ field: 'owner', operator: 'eq', value: '$currentUser.id' }],
    },
    columns: [{ field: 'label', label: 'Firing' }],
  }) as const

/**
 * The studio's trade desk: the trade data components among children
 * (`/trade`, the control) and in a card footer (`/trade-desk`); the buyer list
 * among children and in a card footer (`/buyer-list`); the studio
 * drawer among children (`/studios`) and in a card footer and a breakpoint
 * (`/studio-desk`); and the "my firings" table among children and in a card
 * footer (`/my-firings`).
 */
const tradeDeskApp = {
  name: 'atelier-gres-trade-desk',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'studios',
      permissions: FULL_ACCESS,
      fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
    },
    {
      id: 2,
      name: 'buyers',
      permissions: SIGNED_IN_ONLY,
      fields: [
        { id: 1, name: 'buyer_name', type: 'single-line-text', required: true },
        { id: 2, name: 'price_band', type: 'single-select', options: [TRADE_BAND, 'Trade band B'] },
        {
          id: 3,
          name: 'studio',
          type: 'relationship',
          relatedTable: 'studios',
          relationType: 'many-to-one',
          displayField: 'name',
        },
      ],
    },
    {
      id: 3,
      name: 'firings',
      permissions: FULL_ACCESS,
      fields: [
        { id: 1, name: 'label', type: 'single-line-text', required: true },
        { id: 2, name: 'owner', type: 'user' },
      ],
    },
  ],
  pages: [
    {
      name: 'trade',
      path: '/trade',
      meta: { lang: 'en-US', title: 'Trade', description: 'Trade buyers' },
      components: [...tradeDataComponents],
    },
    {
      name: 'trade-desk',
      path: '/trade-desk',
      meta: { lang: 'en-US', title: 'Trade desk', description: 'Trade buyers at a glance' },
      components: [
        {
          type: 'card',
          children: [{ type: 'text', content: 'Trade buyers this season' }],
          footer: [...tradeDataComponents],
        },
      ],
    },
    {
      name: 'buyer-list',
      path: '/buyer-list',
      meta: { lang: 'en-US', title: 'Buyer list', description: 'The trade buyers, listed' },
      components: [
        tradeBuyerList('inline-buyers'),
        {
          type: 'card',
          children: [{ type: 'text', content: 'Buyers to call back' }],
          footer: [tradeBuyerList('slot-buyers')],
        },
      ],
    },
    {
      name: 'studios',
      path: '/studios',
      meta: { lang: 'en-US', title: 'Studios', description: 'The studios' },
      components: [studioDrawer('studio-drawer')],
    },
    {
      name: 'studio-desk',
      path: '/studio-desk',
      meta: { lang: 'en-US', title: 'Studio desk', description: 'The studios at a glance' },
      components: [
        {
          type: 'card',
          children: [{ type: 'text', content: 'Atelier Grès' }],
          footer: [studioDrawer('studio-footer-drawer')],
        },
        {
          type: 'container',
          children: [{ type: 'text', content: 'Studios on a wide screen' }],
          responsive: { md: { children: [studioDrawer('studio-wide-drawer')] } },
        },
      ],
    },
    {
      name: 'my-firings',
      path: '/my-firings',
      meta: { lang: 'en-US', title: 'My firings', description: 'The firings I booked' },
      components: [
        myFiringsTable('inline-firings'),
        {
          type: 'card',
          props: { 'data-testid': 'firings-card' },
          children: [{ type: 'text', content: 'Firings this week' }],
          footer: [myFiringsTable('slot-firings')],
        },
      ],
    },
  ],
} as const

/** How many times `marker` occurs in the HTML of `path`, fetched by the current session. */
const occurrencesServed = async (page: Page, path: string, marker: string): Promise<number> => {
  const response = await page.request.get(path)
  expect(response.status()).toBe(200)
  return (await response.text()).split(marker).length - 1
}

test.describe('US-PAGES-PAGE-COMPONENTS-005: a data component placed in a named slot', () => {
  test(
    'APP-COMPONENTS-PLACEMENT-018: a data component placed in a card footer serves a reader the table refuses no field list, no select option and no row, as among children',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin, signOut }) => {
      // GIVEN: one trade buyer, readable by signed-in readers only, and the
      // trade data components among children and in a card footer
      await startServerWithSchema(tradeDeskApp)
      await executeQuery([...STUDIO_AND_BUYER])

      // WHEN: an admin asks for the trade desk
      await createAuthenticatedAdmin({ email: 'lea.moreau@atelier-gres.example' })

      // THEN (control): the components in the footer are drawn for her, with
      // the table's select options
      expect(await occurrencesServed(page, '/trade-desk', TRADE_BAND)).toBeGreaterThan(0)

      // WHEN: a signed-out visitor asks for the same pages
      await signOut()
      await page.context().clearCookies()

      // THEN (control): among children, nothing of the table reaches her
      expect(await markersServed(page, '/trade', TRADE_LEDGER_MARKERS)).toEqual([])

      // THEN: in the card footer, nothing of the table reaches her either
      expect(await markersServed(page, '/trade-desk', TRADE_LEDGER_MARKERS)).toEqual([])
    }
  )

  test(
    "APP-COMPONENTS-PLACEMENT-019: a table placed in a card footer with a filter on the current user shows the signed-in reader's own rows, as among children",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser, signOut }) => {
      // GIVEN: Camille booked one firing and Jonas another
      await startServerWithSchema(tradeDeskApp)
      const { user: jonas } = await createAuthenticatedUser({
        email: 'jonas.weber@atelier-gres.example',
        name: 'Jonas Weber',
      })
      await signOut()
      const { user: camille } = await createAuthenticatedUser({
        email: 'camille.roux@atelier-gres.example',
        name: 'Camille Roux',
      })
      await executeQuery([
        `INSERT INTO firings (label, owner) VALUES ('Firing 12, stoneware at 1280', '${camille.id}')`,
        `INSERT INTO firings (label, owner) VALUES ('Firing 13, porcelain at 1300', '${jonas.id}')`,
      ])

      // WHEN: Camille opens her firings
      await page.goto('/my-firings')

      // THEN (control): the table among children shows her firing, and not Jonas's
      const inline = page.locator('#inline-firings')
      await expect(inline).toContainText('Firing 12, stoneware at 1280')
      await expect(inline).not.toContainText('Firing 13, porcelain at 1300')

      // THEN: the table in the card footer shows the same firing, and not Jonas's
      const slotted = page.locator('#slot-firings')
      await expect(slotted).toContainText('Firing 12, stoneware at 1280')
      await expect(slotted).not.toContainText('Firing 13, porcelain at 1300')
    }
  )

  test(
    'APP-COMPONENTS-PLACEMENT-020: a record drawer placed in a card footer or in a breakpoint shows a signed-out visitor no related section of a table they may not read',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin, signOut }) => {
      // GIVEN: a studio drawer whose related section lists the studio's trade
      // buyers, among children and in a card footer and a breakpoint
      await startServerWithSchema(tradeDeskApp)
      await executeQuery([...STUDIO_AND_BUYER])

      // WHEN: an admin asks for the studio desk
      await createAuthenticatedAdmin({ email: 'lea.moreau@atelier-gres.example' })

      // THEN (control): both drawers carry the related section for her
      expect(await occurrencesServed(page, '/studio-desk', RELATED_BUYERS)).toBeGreaterThanOrEqual(
        2
      )

      // WHEN: a signed-out visitor asks for the same pages
      await signOut()
      await page.context().clearCookies()

      // THEN (control): among children, the drawer draws no related section for her
      expect(await markersServed(page, '/studios', RELATED_MARKERS)).toEqual([])

      // THEN: in the card footer and the breakpoint, neither does it
      expect(await markersServed(page, '/studio-desk', RELATED_MARKERS)).toEqual([])
    }
  )
})

test.describe('US-PAGES-PAGE-COMPONENTS-005: the option labels a list is drawn with', () => {
  test(
    'APP-COMPONENTS-PLACEMENT-022: a list bound to a table the reader may not read is served without the option labels of its select fields, among children and in a card footer',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin, signOut }) => {
      // GIVEN: one trade buyer, readable by signed-in readers only, and the
      // buyer list among children and in a card footer
      await startServerWithSchema(tradeDeskApp)
      await executeQuery([...STUDIO_AND_BUYER])

      // WHEN: an admin asks for the buyer list
      await createAuthenticatedAdmin({ email: 'lea.moreau@atelier-gres.example' })

      // THEN (control): both lists are drawn for her with the price band labels
      expect(await occurrencesServed(page, '/buyer-list', TRADE_BAND)).toBeGreaterThanOrEqual(2)

      // WHEN: a signed-out visitor asks for the same page
      await signOut()
      await page.context().clearCookies()

      // THEN: neither list carries a label or a field name of the table
      expect(await markersServed(page, '/buyer-list', TRADE_LEDGER_MARKERS)).toEqual([])
    }
  )
})

// ─────────────────────────────────────────────────────────────────────────────
// Addresses a record value opens (APP-COMPONENTS-PLACEMENT-021, -030)
//
// A record value that begins an address is held to one rule wherever the
// address is written: inside HTML `content`, in a link's `href` or an image's
// `src`, and in the address fields a component declares of its own (a badge's
// and a marker's `href`, an attachment's `href` and `src`, an avatar's `src`),
// it is written only when it is a web address or a path on this site, and the
// address is left out otherwise. A value that follows the author's own path is
// filled as before. The HTML `content` half and the stored web addresses are
// the controls.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The studio's member pages: each member's website and portrait, through
 * author HTML (the control) and through a link and an image.
 */
const memberAddressesApp = {
  name: 'atelier-gres-members',
  tables: [
    {
      id: 1,
      name: 'members',
      permissions: { read: 'all' },
      fields: [
        { id: 1, name: 'slug', type: 'single-line-text', required: true },
        { id: 2, name: 'website', type: 'url' },
        { id: 3, name: 'portrait', type: 'url' },
      ],
    },
  ],
  pages: [
    {
      id: '1',
      name: 'member',
      path: '/members/:slug',
      collection: { table: 'members', slugField: 'slug' },
      components: [
        {
          type: 'container',
          content: '<p><a data-testid="content-site" href="$record.website">Website</a></p>',
        },
        {
          type: 'link',
          props: { 'data-testid': 'prop-site', href: '$record.website' },
          children: ['Website'],
        },
        {
          type: 'image',
          props: { 'data-testid': 'prop-portrait', src: '$record.portrait', alt: 'Portrait' },
        },
        {
          type: 'link',
          props: { 'data-testid': 'prop-self', href: '/members/$record.slug' },
          children: ['Permalink'],
        },
      ],
    },
    {
      id: '2',
      name: 'member-cards',
      path: '/member-cards',
      meta: { lang: 'en-US', title: 'Members', description: 'Every member, with their links' },
      components: [
        {
          type: 'container',
          dataSource: { table: 'members' },
          children: [
            { type: 'text', content: '$record.slug' },
            { type: 'badge', content: 'Website', href: '$record.website' },
            { type: 'marker', content: 'Website', href: '$record.website' },
            {
              type: 'attachment',
              name: 'Portrait',
              media: 'image',
              src: '$record.portrait',
              href: '$record.website',
            },
            { type: 'avatar', src: '$record.portrait', initials: 'AG' },
          ],
        },
      ],
    },
  ],
} as const

/**
 * Two members written straight to the table, as an import does, past the url field's own check: one
 * whose website and portrait are web addresses, one whose website and portrait are inline
 * documents.
 */
const ADA_AND_EVE = `INSERT INTO members (id, slug, website, portrait) VALUES
  (1, 'ada', 'https://ada.example/', 'https://ada.example/portrait.avif'),
  (2, 'eve', 'data:text/html,<p>Opening hours</p>', 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>')`
/** A third imported member, whose website and portrait are script addresses. */
const MARGOT = `INSERT INTO members (id, slug, website, portrait) VALUES
  (3, 'margot', 'javascript:showHours()', 'javascript:showPortrait()')`

test.describe('US-PAGES-PAGE-COMPONENTS-005: an address a record value opens', () => {
  test(
    "APP-COMPONENTS-PLACEMENT-021: a record value that begins a link's address or an image's source is written only when it is a web address or a path on this site, as inside HTML content",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: two members, written straight to the table as an import does, past the url field's
      // own check: one whose website and portrait are web addresses, one whose website and portrait
      // are inline documents
      await startServerWithSchema(memberAddressesApp)
      await executeQuery(
        `INSERT INTO members (id, slug, website, portrait) VALUES
          (1, 'ada', 'https://ada.example/', 'https://ada.example/portrait.avif'),
          (2, 'eve', 'data:text/html,<p>Opening hours</p>', 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>')`
      )

      // WHEN: a visitor opens the first member's page
      await page.goto('/members/ada')

      // THEN: the link and the image carry the stored web addresses
      await expect(page.getByTestId('prop-site')).toHaveAttribute('href', 'https://ada.example/')
      await expect(page.getByTestId('prop-portrait')).toHaveAttribute(
        'src',
        'https://ada.example/portrait.avif'
      )

      // WHEN: a visitor opens the second member's page
      await page.goto('/members/eve')

      // THEN (control): the address in the author's HTML is left empty
      await expect(page.getByTestId('content-site')).toHaveAttribute('href', '')

      // THEN: no link or image on the page takes its address from the stored
      // inline documents, while the path the author wrote is filled as before
      await expect(page.getByTestId('prop-self')).toHaveAttribute('href', '/members/eve')
      await expect(page.locator('[href^="data:"], [src^="data:"]')).toHaveCount(0)
    }
  )

  test(
    "APP-COMPONENTS-PLACEMENT-030: a record value that begins a badge's or a marker's link, an attachment's link or thumbnail, or an avatar's picture is written only when it is a web address or a path on this site",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: three imported members, listed one per row with a badge and a
      // marker linking to the member's website, an attachment showing the
      // portrait and linking to the website, and an avatar showing the portrait
      await startServerWithSchema(memberAddressesApp)
      await executeQuery([ADA_AND_EVE, MARGOT])

      // WHEN: a visitor opens the member list
      await page.goto('/member-cards')

      // THEN (control): the first member's web addresses are written, the
      // website by the badge, the marker and the attachment, the portrait by
      // the attachment and the avatar
      await expect(page.locator('[href="https://ada.example/"]')).toHaveCount(3)
      await expect(page.locator('[src="https://ada.example/portrait.avif"]')).toHaveCount(2)

      // THEN: no badge, marker, attachment or avatar takes its address from an
      // inline document or a script address another member stored
      await expect(
        page.locator('[href^="data:"], [src^="data:"], [href^="javascript:"], [src^="javascript:"]')
      ).toHaveCount(0)
      const html = await (await page.request.get('/member-cards')).text()
      expect(html).not.toContain('data:text/html')
      expect(html).not.toContain('javascript:show')
    }
  )
})

// ─────────────────────────────────────────────────────────────────────────────
// What a reader the table refuses receives of a component bound to it
// (APP-COMPONENTS-PLACEMENT-023 … APP-COMPONENTS-PLACEMENT-029,
// APP-COMPONENTS-PLACEMENT-031, APP-COMPONENTS-PLACEMENT-032)
//
// A component bound to a table its reader may not read either leaves the page
// or keeps only a shape that names nothing of the table: the grid its empty
// frame, the figure its label. An edit form, a map, a tree and a list leave
// the page, among children and in a slot alike: their properties are built
// from the table's declaration (its field names, the labels of its options).
// An edit form needs a read: a reader the table refuses is offered none,
// whatever her update grant, since the records API answers her update as one
// of a record that does not exist. A public form, whose own rule decides who
// may answer it, keeps asking its questions, with the options of its choice
// questions, of a visitor who may not read the table it writes to.
//
// The rows a section draws are placements too: a component in a row template,
// in a section bound to one record, in a specimen or in the footer of a card a
// gallery card's hover overlay holds answers the same read gate (`-028`,
// `-029`), and is narrowed to the fields its reader may read (`-031`). A section
// drawing its own rows, placed in a card footer or a breakpoint of another
// section's row, is read for that row as among its children (`-032`).
// ─────────────────────────────────────────────────────────────────────────────

/** The glaze book: none of it is for a signed-out visitor. */
const GLAZE_MARKERS = [
  'glaze_name',
  'cone_rating',
  'supplier_note',
  'Cone 6 oxidation',
  'Cone 10 reduction',
] as const
/** The kiln log: an admin reads it; a member may update an entry, never read one. */
const KILN_LOG_MARKERS = ['kiln_label', 'firing_curve', 'Slow bisque', 'Fast glaze'] as const
/** The kiln sites a map and a tree draw: none of it is for a signed-out visitor. */
const KILN_SITE_MARKERS = [
  'site_label',
  'kiln_location',
  'kiln_status',
  'parent_site',
  'Firing today',
  'Cooling down',
] as const

/** The kiln band of a firing batch: a member reads the batches, never their band. */
const KILN_BAND_MARKERS = ['kiln_band', 'Bisque band', 'Glaze band'] as const

const GLAZE_LEDGER_ROWS = [
  `INSERT INTO glazes (id, glaze_name, cone_rating, supplier_note) VALUES (1, 'Celadon pale', 'Cone 10 reduction', 'Order from Céramique Rhône')`,
  `INSERT INTO kiln_logs (id, kiln_label, firing_curve) VALUES (1, 'Kiln B, gas', 'Slow bisque')`,
  `INSERT INTO studio_days (id, day_label, day_kind) VALUES (1, 'Monday open studio', 'Open studio'), (2, 'Tuesday kiln day', 'Closed for firing')`,
  `INSERT INTO day_slots (id, slot_label, studio_day) VALUES (1, 'Wheel throwing at 9', 1), (2, 'Glazing at 2', 2)`,
  `INSERT INTO firing_batches (id, batch_label, kiln_band) VALUES (1, 'Batch 41, tea bowls', 'Bisque band')`,
]

/** An edit form bound to the record the page's path names. */
const recordEditForm = (testId: string, table: string, fields: readonly string[]) =>
  ({
    type: 'form',
    props: { 'data-testid': testId },
    dataSource: { table, mode: 'single', param: 'id' },
    fields: fields.map((field) => ({ field })),
    action: { type: 'crud', operation: 'update', table, submitLabel: 'Save' },
  }) as const

const glazeEditForm = (testId: string) =>
  recordEditForm(testId, 'glazes', ['glaze_name', 'cone_rating', 'supplier_note'])

/** A board of the glaze book, a column per cone. */
const glazeBoard = (testId: string) =>
  ({
    type: 'kanban',
    props: { 'data-testid': testId },
    dataSource: { table: 'glazes' },
    kanbanGroupBy: { field: 'cone_rating' },
    card: { children: [{ type: 'text', content: '$record.glaze_name' }] },
  }) as const

/** A chart of the glaze book, a bar per cone. */
const glazeChart = (testId: string) =>
  ({
    type: 'chart',
    props: { 'data-testid': testId },
    dataSource: { table: 'glazes' },
    chartType: 'bar',
    xAxis: { field: 'cone_rating' },
  }) as const

/** A card whose footer holds `footer`. */
const glanceCard = (footer: readonly unknown[]) =>
  ({ type: 'card', children: [{ type: 'text', content: 'At a glance' }], footer }) as const

/** A board of the firing batches, a column per kiln band. */
const batchBoard = (testId: string) =>
  ({
    type: 'kanban',
    props: { 'data-testid': testId },
    dataSource: { table: 'firing_batches' },
    kanbanGroupBy: { field: 'kiln_band' },
    card: { children: [{ type: 'text', content: '$record.batch_label' }] },
  }) as const

/** A chart of the firing batches, a bar per kiln band. */
const batchChart = (testId: string) =>
  ({
    type: 'chart',
    props: { 'data-testid': testId },
    dataSource: { table: 'firing_batches' },
    chartType: 'bar',
    xAxis: { field: 'kiln_band' },
  }) as const

/** The slots booked on the studio day of the row it is drawn in. */
const daySlots = (testId: string) =>
  ({
    type: 'container',
    props: { 'data-testid': testId },
    dataSource: {
      table: 'day_slots',
      filter: [{ field: 'studio_day', operator: 'eq', value: '$record.id' }],
    },
    children: [{ type: 'text', content: 'Slot: $record.slot_label' }],
  }) as const

/**
 * The studio's glaze ledger: an edit form over the glaze book among children
 * and in a card footer (`/glazes/:id/edit`); an edit form over the kiln log
 * (`/kiln-logs/:id/edit`); a map and a tree of the kiln sites (`/kiln-sites`);
 * a list of the glazes, its badge the glaze's cone (`/glaze-list`); the
 * public glaze order form, writing to a table no visitor may read (`/order`);
 * a glaze board and chart in the rows of the studio days (`/studio-days`) and
 * in a section bound to one day (`/studio-days/:id`), as a specimen and in the
 * footer of a card a gallery card's hover overlay holds (`/glaze-showcase`; a
 * chart placed straight in the overlay is refused); a board, a chart and an
 * edit form of the firing batches, whose kiln band only an admin reads, in
 * the rows of the studio days (`/firing-days/:id`) and in a section bound to
 * one day (`/firing-day/:id`); and the slots booked each day, a section of
 * its own placed among a day's children, in a card footer and in a
 * breakpoint (`/day-slots`).
 */
const glazeLedgerApp = {
  name: 'atelier-gres-glaze-ledger',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'glazes',
      permissions: SIGNED_IN_ONLY,
      fields: [
        { id: 1, name: 'glaze_name', type: 'single-line-text', required: true },
        {
          id: 2,
          name: 'cone_rating',
          type: 'single-select',
          options: ['Cone 6 oxidation', 'Cone 10 reduction'],
        },
        { id: 3, name: 'supplier_note', type: 'single-line-text' },
      ],
    },
    {
      id: 2,
      name: 'kiln_logs',
      permissions: {
        read: ['admin'],
        create: ['admin'],
        update: ['admin', 'member'],
        delete: ['admin'],
      },
      fields: [
        { id: 1, name: 'kiln_label', type: 'single-line-text', required: true },
        {
          id: 2,
          name: 'firing_curve',
          type: 'single-select',
          options: ['Slow bisque', 'Fast glaze'],
        },
      ],
    },
    {
      id: 3,
      name: 'kiln_sites',
      permissions: SIGNED_IN_ONLY,
      fields: [
        { id: 1, name: 'site_label', type: 'single-line-text', required: true },
        { id: 2, name: 'kiln_location', type: 'geolocation' },
        {
          id: 3,
          name: 'kiln_status',
          type: 'single-select',
          options: ['Firing today', 'Cooling down'],
        },
        { id: 4, name: 'parent_site', type: 'relationship', relatedTable: 'kiln_sites' },
      ],
    },
    {
      id: 4,
      name: 'glaze_orders',
      permissions: SIGNED_IN_ONLY,
      fields: [
        { id: 1, name: 'customer_name', type: 'single-line-text', required: true },
        {
          id: 2,
          name: 'cone',
          type: 'single-select',
          options: ['Cone 6 oxidation', 'Cone 10 reduction'],
        },
        { id: 3, name: 'margin_note', type: 'single-line-text' },
      ],
    },
    {
      id: 5,
      name: 'studio_days',
      permissions: FULL_ACCESS,
      fields: [
        { id: 1, name: 'day_label', type: 'single-line-text', required: true },
        {
          id: 2,
          name: 'day_kind',
          type: 'single-select',
          options: ['Open studio', 'Closed for firing'],
        },
      ],
    },
    {
      id: 6,
      name: 'day_slots',
      permissions: FULL_ACCESS,
      fields: [
        { id: 1, name: 'slot_label', type: 'single-line-text', required: true },
        {
          id: 2,
          name: 'studio_day',
          type: 'relationship',
          relatedTable: 'studio_days',
          relationType: 'many-to-one',
        },
      ],
    },
    {
      id: 7,
      name: 'firing_batches',
      permissions: {
        read: ['admin', 'member'],
        create: ['admin'],
        update: ['admin', 'member'],
        delete: ['admin'],
        fields: [{ field: 'kiln_band', read: ['admin'], write: ['admin'] }],
      },
      fields: [
        { id: 1, name: 'batch_label', type: 'single-line-text', required: true },
        {
          id: 2,
          name: 'kiln_band',
          type: 'single-select',
          options: ['Bisque band', 'Glaze band'],
        },
      ],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'glaze-order',
      title: 'Order a glaze batch',
      submitTo: { table: 'glaze_orders' },
      fields: [
        { kind: 'table-field', column: 'customer_name', label: 'Your name', required: true },
        { kind: 'table-field', column: 'cone', label: 'Firing cone' },
      ],
    },
  ],
  pages: [
    {
      name: 'glaze-edit',
      path: '/glazes/:id/edit',
      meta: { lang: 'en-US', title: 'Edit glaze', description: 'Edit a glaze of the book' },
      components: [
        glazeEditForm('inline-glaze-form'),
        {
          type: 'card',
          children: [{ type: 'text', content: 'This glaze, at a glance' }],
          footer: [glazeEditForm('slot-glaze-form')],
        },
      ],
    },
    {
      name: 'kiln-log-edit',
      path: '/kiln-logs/:id/edit',
      meta: { lang: 'en-US', title: 'Edit kiln log', description: 'Correct a firing entry' },
      components: [recordEditForm('kiln-log-form', 'kiln_logs', ['kiln_label', 'firing_curve'])],
    },
    {
      name: 'kiln-sites',
      path: '/kiln-sites',
      meta: { lang: 'en-US', title: 'Kiln sites', description: 'Where the kilns are' },
      components: [
        {
          type: 'map',
          props: { 'data-testid': 'kiln-site-map' },
          dataSource: { table: 'kiln_sites' },
          locationField: 'kiln_location',
          labelField: 'site_label',
          colorField: 'kiln_status',
        },
        {
          type: 'card',
          children: [{ type: 'text', content: 'Sites by building' }],
          footer: [
            {
              type: 'tree',
              props: { 'data-testid': 'kiln-site-tree', 'aria-label': 'Kiln sites' },
              dataSource: { table: 'kiln_sites' },
              parentField: 'parent_site',
              labelField: 'site_label',
            },
          ],
        },
      ],
    },
    {
      name: 'glaze-list',
      path: '/glaze-list',
      meta: { lang: 'en-US', title: 'Glazes', description: 'The glaze book, listed' },
      components: [
        {
          type: 'list',
          props: { 'data-testid': 'glaze-list' },
          dataSource: { table: 'glazes' },
          listDisplay: {
            itemTemplate: { title: '$record.glaze_name', badge: '$record.cone_rating' },
          },
        },
      ],
    },
    {
      name: 'order',
      path: '/order',
      meta: { lang: 'en-US', title: 'Order', description: 'Order a glaze batch' },
      components: [{ type: 'form', formRef: 'glaze-order', props: { headingLevel: 'h2' } }],
    },
    {
      name: 'studio-days',
      path: '/studio-days',
      meta: { lang: 'en-US', title: 'Studio days', description: 'The week at the studio' },
      components: [
        {
          type: 'container',
          dataSource: { table: 'studio_days' },
          children: [
            { type: 'text', content: '$record.day_label' },
            glazeBoard('row-glaze-board'),
            glanceCard([glazeChart('row-glaze-chart')]),
          ],
        },
      ],
    },
    {
      name: 'studio-day',
      path: '/studio-days/:id',
      meta: { lang: 'en-US', title: 'Studio day', description: 'One day at the studio' },
      components: [
        {
          type: 'container',
          dataSource: { table: 'studio_days', mode: 'single', param: 'id' },
          children: [
            { type: 'text', content: '$record.day_label' },
            glazeBoard('day-glaze-board'),
            glanceCard([glazeChart('day-glaze-chart')]),
          ],
        },
      ],
    },
    {
      name: 'glaze-showcase',
      path: '/glaze-showcase',
      meta: { lang: 'en-US', title: 'Showcase', description: 'The glaze board, as a specimen' },
      components: [
        { type: 'specimen', component: glazeBoard('specimen-glaze-board') },
        {
          type: 'gallery',
          props: { 'data-testid': 'day-gallery' },
          dataSource: { table: 'studio_days' },
          galleryCard: {
            children: [{ type: 'text', content: '$record.day_label' }],
            hoverOverlay: { children: [glanceCard([glazeChart('overlay-glaze-chart')])] },
          },
        },
      ],
    },
    {
      name: 'firing-days',
      path: '/firing-days/:id',
      meta: { lang: 'en-US', title: 'Firing days', description: 'The batches, day by day' },
      components: [
        {
          type: 'container',
          dataSource: { table: 'studio_days' },
          children: [
            { type: 'text', content: '$record.day_label' },
            batchBoard('row-batch-board'),
            glanceCard([batchChart('row-batch-chart')]),
            recordEditForm('row-batch-form', 'firing_batches', ['batch_label', 'kiln_band']),
          ],
        },
      ],
    },
    {
      name: 'firing-day',
      path: '/firing-day/:id',
      meta: { lang: 'en-US', title: 'Firing day', description: 'The batches of one day' },
      components: [
        {
          type: 'container',
          dataSource: { table: 'studio_days', mode: 'single', param: 'id' },
          children: [
            { type: 'text', content: '$record.day_label' },
            batchBoard('day-batch-board'),
            glanceCard([
              batchChart('day-batch-chart'),
              recordEditForm('day-batch-form', 'firing_batches', ['batch_label', 'kiln_band']),
            ]),
          ],
        },
      ],
    },
    {
      name: 'day-slots',
      path: '/day-slots',
      meta: { lang: 'en-US', title: 'Day slots', description: 'What is booked each day' },
      components: [
        {
          type: 'container',
          dataSource: { table: 'studio_days' },
          children: [
            { type: 'text', content: '$record.day_label' },
            daySlots('child-slots'),
            glanceCard([daySlots('footer-slots')]),
            {
              type: 'container',
              children: [{ type: 'text', content: 'On a wide screen' }],
              responsive: { md: { children: [daySlots('wide-slots')] } },
            },
          ],
        },
      ],
    },
  ],
} as const

/** Every test id of `testIds` an element of the HTML of `path`, fetched by the current session, carries. */
const testIdsServed = async (
  page: Page,
  path: string,
  testIds: readonly string[]
): Promise<readonly string[]> => {
  const response = await page.request.get(path)
  expect(response.status()).toBe(200)
  const html = await response.text()
  return testIds.filter((testId) => html.includes(`data-testid="${testId}"`))
}

test.describe('US-PAGES-PAGE-COMPONENTS-005: a component bound to a table its reader may not read', () => {
  test(
    'APP-COMPONENTS-PLACEMENT-023: an edit form bound to one record of a table the reader may not read leaves the page, with every field name and option label of the table, among children and in a card footer',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin, signOut }) => {
      // GIVEN: a glaze of the book, readable by signed-in readers only, and its
      // edit form among children and in a card footer
      await startServerWithSchema(glazeLedgerApp)
      await executeQuery([...GLAZE_LEDGER_ROWS])

      // WHEN: an admin opens the glaze's edit page
      await createAuthenticatedAdmin({ email: 'lea.moreau.glazes@atelier-gres.example' })

      // THEN (control): both forms are drawn for her, with the cone options
      expect(
        await testIdsServed(page, '/glazes/1/edit', ['inline-glaze-form', 'slot-glaze-form'])
      ).toEqual(['inline-glaze-form', 'slot-glaze-form'])
      expect(await markersServed(page, '/glazes/1/edit', GLAZE_MARKERS)).toEqual(GLAZE_MARKERS)

      // WHEN: a signed-out visitor opens the same page
      await signOut()
      await page.context().clearCookies()

      // THEN: neither form is served, and nothing of the glaze book: no field
      // name, no option label, in the HTML or in any island's properties
      expect(
        await testIdsServed(page, '/glazes/1/edit', ['inline-glaze-form', 'slot-glaze-form'])
      ).toEqual([])
      expect(await markersServed(page, '/glazes/1/edit', GLAZE_MARKERS)).toEqual([])
    }
  )

  test(
    'APP-COMPONENTS-PLACEMENT-024: an edit form bound to one record of a table whose reader may update it but not read it leaves the page for her, as the records API answers her update as one of a record that does not exist',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: a kiln log entry an admin reads, and that a member's role may
      // update without reading
      await startServerWithSchema(glazeLedgerApp)
      await executeQuery([...GLAZE_LEDGER_ROWS])

      // WHEN: an admin opens the entry's edit page
      await createAuthenticatedAdmin({ email: 'lea.moreau.kiln@atelier-gres.example' })

      // THEN (control): the form is drawn for her, with the firing curves
      expect(await testIdsServed(page, '/kiln-logs/1/edit', ['kiln-log-form'])).toEqual([
        'kiln-log-form',
      ])
      expect(await markersServed(page, '/kiln-logs/1/edit', KILN_LOG_MARKERS)).toEqual(
        KILN_LOG_MARKERS
      )

      // WHEN: Malik, a member, opens the same page
      await createAuthenticatedMember({ email: 'malik.benali.kiln@atelier-gres.example' })

      // AND (control): the records API answers his update of the entry as one
      // of a record that does not exist
      const update = await page.request.patch('/api/tables/kiln_logs/records/1', {
        data: { kiln_label: 'Kiln B, gas (relined)' },
      })
      expect(update.status()).toBe(404)

      // THEN: no edit form is served to him, and nothing of the kiln log
      expect(await testIdsServed(page, '/kiln-logs/1/edit', ['kiln-log-form'])).toEqual([])
      expect(await markersServed(page, '/kiln-logs/1/edit', KILN_LOG_MARKERS)).toEqual([])
    }
  )

  test(
    'APP-COMPONENTS-PLACEMENT-025: a map and a tree bound to a table the reader may not read leave the page, with every field name of the table, among children and in a card footer',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, signOut }) => {
      // GIVEN: the kiln sites, readable by signed-in readers only, drawn as a
      // map among children and as a tree in a card footer
      await startServerWithSchema(glazeLedgerApp)

      // WHEN: an admin opens the kiln sites page
      await createAuthenticatedAdmin({ email: 'lea.moreau.sites@atelier-gres.example' })

      // THEN (control): the map and the tree are drawn for her, from the
      // table's fields
      expect(await testIdsServed(page, '/kiln-sites', ['kiln-site-map', 'kiln-site-tree'])).toEqual(
        ['kiln-site-map', 'kiln-site-tree']
      )
      expect(await markersServed(page, '/kiln-sites', ['site_label', 'kiln_location'])).toEqual([
        'site_label',
        'kiln_location',
      ])

      // WHEN: a signed-out visitor opens the same page
      await signOut()
      await page.context().clearCookies()

      // THEN: neither is served, and no field name or option label of the table
      expect(await testIdsServed(page, '/kiln-sites', ['kiln-site-map', 'kiln-site-tree'])).toEqual(
        []
      )
      expect(await markersServed(page, '/kiln-sites', KILN_SITE_MARKERS)).toEqual([])
    }
  )

  test(
    'APP-COMPONENTS-PLACEMENT-026: a list bound to a table the reader may not read leaves the page, with the field names its item template refers to',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin, signOut }) => {
      // GIVEN: the glaze book, readable by signed-in readers only, listed with
      // each glaze's cone as its badge
      await startServerWithSchema(glazeLedgerApp)
      await executeQuery([...GLAZE_LEDGER_ROWS])

      // WHEN: an admin opens the glaze list
      await createAuthenticatedAdmin({ email: 'lea.moreau.list-b@atelier-gres.example' })

      // THEN (control): the list is drawn for her, its badge the glaze's cone
      expect(await testIdsServed(page, '/glaze-list', ['glaze-list'])).toEqual(['glaze-list'])
      expect(await markersServed(page, '/glaze-list', ['cone_rating'])).toEqual(['cone_rating'])

      // WHEN: a signed-out visitor opens the same page
      await signOut()
      await page.context().clearCookies()

      // THEN: the list is not served, nor the field names its template names
      expect(await testIdsServed(page, '/glaze-list', ['glaze-list'])).toEqual([])
      expect(await markersServed(page, '/glaze-list', GLAZE_MARKERS)).toEqual([])
    }
  )

  test(
    'APP-COMPONENTS-PLACEMENT-027: a public form writing to a table its visitor may not read asks a signed-out visitor its questions, with the options of its choice questions, and files her answer',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the public glaze order form, embedded on a page, writing to a
      // table only signed-in readers may read
      await startServerWithSchema(glazeLedgerApp)

      // WHEN: a signed-out visitor opens the order page
      const html = await (await page.request.get('/order')).text()
      await page.goto('/order')
      await waitForIslandReady(page)

      // THEN: she is asked her name and the firing cone, with both cones offered
      await expect(page.getByLabel('Your name')).toBeVisible()
      expect(html).toContain('Firing cone')
      expect(html).toContain('Cone 6 oxidation')
      expect(html).toContain('Cone 10 reduction')

      // AND: the page names no field the form does not ask
      expect(html).not.toContain('margin_note')

      // WHEN: she answers, choosing the second cone, and submits
      await page.getByLabel('Your name').fill('Noémie Garnier')
      await page.getByRole('combobox', { name: 'Firing cone' }).click()
      await page.getByRole('option', { name: 'Cone 10 reduction' }).click()
      const submitted = page.waitForResponse(
        (r) =>
          r.url().includes('/api/forms/glaze-order/submissions') && r.request().method() === 'POST'
      )
      await page.getByRole('button', { name: 'Submit' }).click()

      // THEN: her order is filed, with the cone she chose
      expect((await submitted).status()).toBe(201)
      const order = await executeQuery(
        `SELECT customer_name, cone FROM glaze_orders WHERE customer_name = 'Noémie Garnier'`
      )
      expect(order.cone).toBe('Cone 10 reduction')
    }
  )

  test(
    'APP-COMPONENTS-PLACEMENT-028: a component bound to a table the reader may not read leaves the page in the rows of a section and in a section bound to one record, as among children',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin, signOut }) => {
      // GIVEN: the studio days, which everyone reads, each drawn with a board
      // of the glaze book among its children and a chart of it in a card
      // footer; and the same two in a section bound to one day
      await startServerWithSchema(glazeLedgerApp)
      await executeQuery([...GLAZE_LEDGER_ROWS])
      const boards = ['row-glaze-board', 'row-glaze-chart']
      const day = ['day-glaze-board', 'day-glaze-chart']

      // WHEN: an admin opens the week and one day
      await createAuthenticatedAdmin({ email: 'lea.moreau.days@atelier-gres.example' })

      // THEN (control): the board and the chart are drawn in the rows and in
      // the day, from the glaze book
      expect(await testIdsServed(page, '/studio-days', boards)).toEqual(boards)
      expect(await testIdsServed(page, '/studio-days/1', day)).toEqual(day)
      expect(await markersServed(page, '/studio-days', GLAZE_MARKERS)).toEqual(GLAZE_MARKERS)
      expect(await markersServed(page, '/studio-days/1', GLAZE_MARKERS)).toEqual(GLAZE_MARKERS)

      // WHEN: a signed-out visitor opens the same pages
      await signOut()
      await page.context().clearCookies()

      // THEN: she reads the studio days, and neither the board nor the chart
      // is served, nor anything of the glaze book
      expect(await markersServed(page, '/studio-days', ['Monday open studio'])).toEqual([
        'Monday open studio',
      ])
      expect(await testIdsServed(page, '/studio-days', boards)).toEqual([])
      expect(await testIdsServed(page, '/studio-days/1', day)).toEqual([])
      expect(await markersServed(page, '/studio-days', GLAZE_MARKERS)).toEqual([])
      expect(await markersServed(page, '/studio-days/1', GLAZE_MARKERS)).toEqual([])
    }
  )

  test(
    "APP-COMPONENTS-PLACEMENT-029: a component bound to a table the reader may not read leaves a specimen's drawing and the footer of a card placed in a gallery card's hover overlay, with everything of the table",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedAdmin, signOut }) => {
      // GIVEN: a board of the glaze book shown as a specimen, and a gallery of
      // the studio days whose hover overlay holds a card, a chart of the glaze
      // book in its footer
      await startServerWithSchema(glazeLedgerApp)
      await executeQuery([...GLAZE_LEDGER_ROWS])

      // WHEN: an admin opens the showcase
      await createAuthenticatedAdmin({ email: 'lea.moreau.showcase@atelier-gres.example' })

      // THEN (control): the specimen draws the board, and the gallery's cards
      // are handed the chart, bound to the glaze book
      expect(await testIdsServed(page, '/glaze-showcase', ['specimen-glaze-board'])).toEqual([
        'specimen-glaze-board',
      ])
      expect(
        await markersInIslandProps(page, '/glaze-showcase', 'gallery', [
          'overlay-glaze-chart',
          'cone_rating',
        ])
      ).toEqual(['overlay-glaze-chart', 'cone_rating'])

      // WHEN: a signed-out visitor opens the same page
      await signOut()
      await page.context().clearCookies()

      // THEN: the specimen draws no board, the gallery's cards are handed no
      // chart, and nothing of the glaze book is served, drawn or printed
      expect(await testIdsServed(page, '/glaze-showcase', ['specimen-glaze-board'])).toEqual([])
      expect(
        await markersInIslandProps(page, '/glaze-showcase', 'gallery', [
          'overlay-glaze-chart',
          'cone_rating',
        ])
      ).toEqual([])
      expect(await markersServed(page, '/glaze-showcase', GLAZE_MARKERS)).toEqual([])
    }
  )

  test(
    'APP-COMPONENTS-PLACEMENT-031: a member who may read a table but not one of its fields is served no option label and no input of that field, in the rows of a section and in a section bound to one record',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signOut,
    }) => {
      // GIVEN: firing batches a member reads, whose kiln band only an admin
      // reads, drawn as a board grouped by band, a chart of the bands and an
      // edit form, in the rows of the studio days and in a section bound to
      // one day
      await startServerWithSchema(glazeLedgerApp)
      await executeQuery([...GLAZE_LEDGER_ROWS])
      const rows = ['row-batch-board', 'row-batch-chart', 'row-batch-form']
      const day = ['day-batch-board', 'day-batch-chart', 'day-batch-form']

      // WHEN: an admin opens the batches of the week and of one day
      await createAuthenticatedAdmin({ email: 'lea.moreau.batches@atelier-gres.example' })

      // THEN (control): the board's columns and the chart's bars are the kiln
      // bands, and the edit form asks for the band
      for (const path of ['/firing-days/1', '/firing-day/1']) {
        expect(await markersServed(page, path, KILN_BAND_MARKERS)).toEqual(KILN_BAND_MARKERS)
        expect(await markersServed(page, path, ['name="kiln_band"'])).toEqual(['name="kiln_band"'])
      }

      // WHEN: Malik, a member, opens the same pages
      await signOut()
      await createAuthenticatedMember({ email: 'malik.benali.batches@atelier-gres.example' })

      // THEN: the board, the chart and the edit form are drawn for him, the
      // form asking for the batch's label
      expect(await testIdsServed(page, '/firing-days/1', rows)).toEqual(rows)
      expect(await testIdsServed(page, '/firing-day/1', day)).toEqual(day)
      expect(await markersServed(page, '/firing-day/1', ['name="batch_label"'])).toEqual([
        'name="batch_label"',
      ])

      // AND: no label of a kiln band reaches him, as a column, a bar or an
      // option, and the edit form has no input for the band
      expect(await markersServed(page, '/firing-days/1', KILN_BAND_MARKERS)).toEqual([])
      expect(await markersServed(page, '/firing-day/1', KILN_BAND_MARKERS)).toEqual([])
    }
  )

  test(
    "APP-COMPONENTS-PLACEMENT-032: a section drawing its own rows, placed in a card footer or a breakpoint of another section's row, is drawn for that row as among its children",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: two studio days, each with one slot booked, drawn with the
      // slots of the day among the day's children, in a card footer and in a
      // breakpoint
      await startServerWithSchema(glazeLedgerApp)
      await executeQuery([...GLAZE_LEDGER_ROWS])

      // WHEN: a visitor opens the day slots
      await page.goto('/day-slots')

      // THEN (control): among each day's children, the slots show that day's
      // booking
      const children = page.getByTestId('child-slots')
      await expect(children).toHaveCount(2)
      await expect(children.nth(0)).toHaveText('Slot: Wheel throwing at 9')
      await expect(children.nth(1)).toHaveText('Slot: Glazing at 2')

      // THEN: in the card footer and in the breakpoint, the slots show the
      // same booking for the same day, and no reference is left unfilled
      for (const testId of ['footer-slots', 'wide-slots']) {
        const placed = page.getByTestId(testId)
        await expect(placed).toHaveCount(2)
        await expect(placed.nth(0)).toHaveText('Slot: Wheel throwing at 9')
        await expect(placed.nth(1)).toHaveText('Slot: Glazing at 2')
      }
      expect(await (await page.request.get('/day-slots')).text()).not.toContain('$record.')
    }
  )
})

// ─────────────────────────────────────────────────────────────────────────────
// A template placed in a board card or a gallery card (APP-COMPONENTS-PLACEMENT-033
// … APP-COMPONENTS-PLACEMENT-036)
//
// A board's `card.children`, a gallery's `galleryCard.children` and its
// `hoverOverlay.children` place components like any other list, so a template
// placed there by `$ref` is expanded on the server exactly as in a list row:
// its placement variables are filled, and the `$record.*` tokens they carry are
// filled from each card's own record. A reference to a template that does not
// exist, and a template holding a data component, are refused when the app is
// read, as the same reference or the same data component written inline is.
// The inline text beside each reference is the control.
// ─────────────────────────────────────────────────────────────────────────────

/** The label a piece card draws through a template, from the variable it is placed with. */
const PIECE_LABEL_TEMPLATE = {
  name: 'piece-label',
  type: 'text',
  props: { 'data-testid': 'piece-label' },
  content: 'Label: $label',
} as const

/** The template placed by reference, its variable carrying the card's own record value. */
const pieceLabelByRef = { $ref: 'piece-label', vars: { label: '$record.title' } } as const

/** The showroom's pieces, one per board column. */
const LABELLED_PIECES = [
  `INSERT INTO pieces (title, stage) VALUES ('Stoneware bowl, ash glaze', 'Glazed')`,
  `INSERT INTO pieces (title, stage) VALUES ('Porcelain cup, celadon', 'Fired')`,
]

/** A board (`/label-board`) and a gallery (`/label-gallery`) whose cards place the label template. */
const labelledCardsApp = {
  name: 'atelier-gres-labels',
  components: [PIECE_LABEL_TEMPLATE],
  tables: [
    {
      id: 1,
      name: 'pieces',
      permissions: FULL_ACCESS,
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        { id: 2, name: 'stage', type: 'single-select', options: ['Thrown', 'Glazed', 'Fired'] },
      ],
    },
  ],
  pages: [
    {
      name: 'label-board',
      path: '/label-board',
      meta: { lang: 'en-US', title: 'Label board', description: 'Pieces by stage, labelled' },
      components: [
        {
          type: 'kanban',
          dataSource: { table: 'pieces' },
          kanbanGroupBy: { field: 'stage' },
          card: {
            children: [{ type: 'text', element: 'h3', content: '$record.title' }, pieceLabelByRef],
          },
        },
      ],
    },
    {
      name: 'label-gallery',
      path: '/label-gallery',
      meta: { lang: 'en-US', title: 'Label gallery', description: 'The pieces on show, labelled' },
      components: [
        {
          type: 'gallery',
          dataSource: { table: 'pieces' },
          galleryCard: {
            children: [{ type: 'text', element: 'h3', content: '$record.title' }, pieceLabelByRef],
            hoverOverlay: { children: [pieceLabelByRef] },
          },
        },
      ],
    },
  ],
} as const

/** The board page of {@link labelledCardsApp} with its card children replaced. */
const boardCardApp = (cardChildren: readonly unknown[], templates: readonly unknown[]) => ({
  ...labelledCardsApp,
  components: templates,
  pages: [
    {
      name: 'label-board',
      path: '/label-board',
      components: [
        {
          type: 'kanban',
          dataSource: { table: 'pieces' },
          kanbanGroupBy: { field: 'stage' },
          card: { children: cardChildren },
        },
      ],
    },
  ],
})

/** The gallery page of {@link labelledCardsApp} with its card children replaced. */
const galleryCardApp = (cardChildren: readonly unknown[], templates: readonly unknown[]) => ({
  ...labelledCardsApp,
  components: templates,
  pages: [
    {
      name: 'label-gallery',
      path: '/label-gallery',
      components: [
        {
          type: 'gallery',
          dataSource: { table: 'pieces' },
          galleryCard: { children: cardChildren },
        },
      ],
    },
  ],
})

/** A template wrapping a list of the pieces: a data component, which no card may hold. */
const PIECE_LIST_TEMPLATE = {
  name: 'piece-list',
  type: 'container',
  children: [
    {
      type: 'list',
      dataSource: { table: 'pieces' },
      children: [{ type: 'text', content: '$record.title' }],
    },
  ],
} as const

/** `sovrium validate` run on `config`, written to a fresh directory as `app.yaml` (JSON is YAML). */
const validateConfig = async (config: object) => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-card-templates-'))
  try {
    const path = join(dir, 'app.yaml')
    await writeFile(path, JSON.stringify(config, null, 2), 'utf-8')
    return await captureCliCommand('validate', [path])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// An address option written at a component's top level, on a collection page
// (APP-COMPONENTS-PLACEMENT-037, APP-COMPONENTS-PLACEMENT-038)
//
// A collection page fills its record into each component's `props`, `content`,
// children and slots, and into the address options a component declares of its
// own at its top level: a badge's and a marker's `href`, an attachment's `href`
// and `src`. Those are held to the address rule of `-021` and `-030`: a web
// address or a path on this site is written, anything else leaves the address
// out while the component is still drawn. A link whose `href` sits under
// `props` is the control.
// ─────────────────────────────────────────────────────────────────────────────

/** A member page per member, each address option written at the top level. */
const memberProfileApp = {
  name: 'atelier-gres-profiles',
  tables: [
    {
      id: 1,
      name: 'members',
      permissions: { read: 'all' },
      fields: [
        { id: 1, name: 'slug', type: 'single-line-text', required: true },
        { id: 2, name: 'website', type: 'url' },
        { id: 3, name: 'portrait', type: 'url' },
      ],
    },
  ],
  pages: [
    {
      id: '1',
      name: 'member-profile',
      path: '/profiles/:slug',
      collection: { table: 'members', slugField: 'slug' },
      components: [
        { type: 'text', element: 'h1', content: '$record.slug' },
        {
          type: 'link',
          props: { 'data-testid': 'prop-site', href: '$record.website' },
          children: ['Website'],
        },
        {
          type: 'badge',
          props: { 'data-testid': 'badge-site' },
          content: 'Studio site',
          href: '$record.website',
        },
        {
          type: 'marker',
          props: { 'data-testid': 'marker-site' },
          content: 'Studio map',
          href: '$record.website',
        },
        {
          type: 'attachment',
          props: { 'data-testid': 'attachment-portrait' },
          name: 'Portrait',
          media: 'image',
          src: '$record.portrait',
          href: '$record.website',
        },
      ],
    },
  ],
} as const

test.describe('US-PAGES-PAGE-COMPONENTS-005: a template in a card, an address at the top level', () => {
  test(
    'APP-COMPONENTS-PLACEMENT-033: a template placed by reference in a board card draws in every card, its variables filled from that card’s record, as in a list row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a board of two pieces whose card holds the piece's title written
      // inline and the label template placed by `$ref` with
      // `label: $record.title`
      await startServerWithSchema(labelledCardsApp)
      await executeQuery(LABELLED_PIECES)

      // WHEN: a visitor opens the board
      await page.goto('/label-board')

      // THEN (control): each card draws its inline title
      await expect(page.getByText('Stoneware bowl, ash glaze', { exact: true })).toBeVisible()
      await expect(page.getByText('Porcelain cup, celadon', { exact: true })).toBeVisible()

      // THEN: each card draws the template, filled from its own record
      await expect(page.getByText('Label: Stoneware bowl, ash glaze')).toBeVisible()
      await expect(page.getByText('Label: Porcelain cup, celadon')).toBeVisible()

      // AND: no variable or record token is printed as written
      await expect(page.locator('body')).not.toContainText('$label')
      await expect(page.locator('body')).not.toContainText('$record')
    }
  )

  test(
    'APP-COMPONENTS-PLACEMENT-034: a template placed by reference in a gallery card, in its body and its hover overlay, draws in every card, its variables filled from that card’s record',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a gallery of two pieces whose card body holds the title written
      // inline beside the label template, and whose hover overlay places the
      // same template
      await startServerWithSchema(labelledCardsApp)
      await executeQuery(LABELLED_PIECES)

      // WHEN: a visitor opens the gallery
      await page.goto('/label-gallery')

      // THEN (control): each card draws its inline title
      const bowlTitle = page.getByText('Stoneware bowl, ash glaze', { exact: true })
      await expect(bowlTitle).toBeVisible()
      await expect(page.getByText('Porcelain cup, celadon', { exact: true })).toBeVisible()

      // THEN: each card's body draws the template, filled from its own record
      await expect(page.getByText('Label: Stoneware bowl, ash glaze').first()).toBeVisible()
      await expect(page.getByText('Label: Porcelain cup, celadon').first()).toBeVisible()

      // WHEN: the visitor points at the bowl's card
      const bowlCard = page.locator('[data-role="gallery-card"]').filter({ has: bowlTitle })
      const bowlOverlay = bowlCard.locator('[data-role="gallery-card-overlay"]')
      await bowlCard.hover()

      // THEN: the hover overlay draws the template too, filled from the bowl
      await expect(bowlOverlay.getByText('Label: Stoneware bowl, ash glaze')).toBeVisible()

      // AND: no variable or record token is printed as written
      await expect(page.locator('body')).not.toContainText('$label')
      await expect(page.locator('body')).not.toContainText('$record')
    }
  )

  test(
    'APP-COMPONENTS-PLACEMENT-035: a reference in a board card or a gallery card to a template that does not exist is refused when the app is read, naming the missing template',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a board card and a gallery card each placing `piece-lable`, a
      // template no `components` entry declares
      const misspelt = { $ref: 'piece-lable', vars: { label: '$record.title' } }

      // WHEN: the app is read with the board
      // THEN: it is refused, naming the missing template
      await expect(
        startServerWithSchema(boardCardApp([misspelt], [PIECE_LABEL_TEMPLATE]))
      ).rejects.toThrow(/piece-lable/)

      // WHEN: the app is read with the gallery
      // THEN: it is refused the same way
      await expect(
        startServerWithSchema(galleryCardApp([misspelt], [PIECE_LABEL_TEMPLATE]))
      ).rejects.toThrow(/piece-lable/)

      // AND (positive control): the board spelling the name right boots and
      // draws its cards
      const pieceTitle = { type: 'text', element: 'h3', content: '$record.title' }
      await startServerWithSchema(
        boardCardApp([pieceTitle, pieceLabelByRef], [PIECE_LABEL_TEMPLATE])
      )
      await executeQuery(LABELLED_PIECES)
      await page.goto('/label-board')
      await expect(page.getByText('Porcelain cup, celadon', { exact: true })).toBeVisible()
    }
  )

  test(
    'APP-COMPONENTS-PLACEMENT-036: a template holding a data component, placed in a board card or a gallery card, is refused at validate and at start, naming the card, the template, the data component and to place it on the page; placed on the page beside the board, it is drawn',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the `piece-list` template, a container around a list of the
      // pieces, placed in a board card and in a gallery card beside the
      // piece's title
      const pieceTitle = { type: 'text', element: 'h3', content: '$record.title' }
      const listByRef = { $ref: 'piece-list' }
      const board = boardCardApp([pieceTitle, listByRef], [PIECE_LIST_TEMPLATE])
      const gallery = galleryCardApp([pieceTitle, listByRef], [PIECE_LIST_TEMPLATE])

      for (const [app, card] of [
        [board, 'card'],
        [gallery, 'galleryCard'],
      ] as const) {
        // WHEN: `sovrium validate` reads the app placing the template in a card
        const { exitCode, stderr } = await validateConfig(app)

        // THEN: it is refused, naming where the template is placed, the
        // template, its data component and where to place it instead
        expect(exitCode, stderr).toBe(1)
        expect(stderr).toContain(
          `pages[0].components[0].${card}.children[1] places template "piece-list", which holds a data component (\`list\`): a card draws only components bound to its record. Place the \`list\` on the page instead.`
        )
        expect(stderr).not.toMatch(/Warning:.*piece-list/)
      }

      // AND: the board does not start either, for the same reason
      await expect(startServerWithSchema(board)).rejects.toThrow(
        /places template "piece-list"[\s\S]*Place the `list` on the page instead/
      )

      // WHEN (control): the template is placed on the page, under the board
      const boardPage = boardCardApp([pieceTitle], [PIECE_LIST_TEMPLATE])
      await startServerWithSchema({
        ...boardPage,
        pages: boardPage.pages.map((labelBoard) => ({
          ...labelBoard,
          components: [...labelBoard.components, listByRef],
        })),
      })
      await executeQuery(LABELLED_PIECES)
      await page.goto('/label-board')

      // THEN: each piece is drawn twice, by its card and by the list
      await expect(page.getByText('Stoneware bowl, ash glaze', { exact: true })).toHaveCount(2)
      await expect(page.getByText('Porcelain cup, celadon', { exact: true })).toHaveCount(2)
    }
  )

  test(
    'APP-COMPONENTS-PLACEMENT-037: on a collection page, a badge’s and a marker’s link and an attachment’s link and image written at the component’s top level take the record’s value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: Ada's member page, whose badge, marker and attachment carry
      // `href: $record.website` (and the attachment `src: $record.portrait`)
      // at their top level, beside a link whose `href` sits under `props`
      await startServerWithSchema(memberProfileApp)
      await executeQuery([
        `INSERT INTO members (id, slug, website, portrait) VALUES
          (1, 'ada', 'https://ada.example/', 'https://ada.example/portrait.avif')`,
      ])

      // WHEN: a visitor opens Ada's page
      await page.goto('/profiles/ada')

      // THEN (control): the page is Ada's, and the link under `props` leads to
      // her website
      await expect(page.locator('h1')).toHaveText('ada')
      await expect(page.getByTestId('prop-site')).toHaveAttribute('href', 'https://ada.example/')

      // THEN: the badge, the marker and the attachment link to her website,
      // and the attachment shows her portrait
      await expect(page.locator('[href="https://ada.example/"]')).toHaveCount(4)
      await expect(page.locator('[src="https://ada.example/portrait.avif"]')).toHaveCount(1)

      // AND: no address keeps the token as written
      await expect(page.locator('[href*="$record"], [src*="$record"]')).toHaveCount(0)
    }
  )

  test(
    'APP-COMPONENTS-PLACEMENT-038: on a collection page, a record value the address rule refuses leaves a top-level link or image out, and the badge, marker and attachment are still drawn',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: two members an import wrote past the url field's own check: Eve's website and
      // portrait are inline documents, Margot's are script addresses
      await startServerWithSchema(memberProfileApp)
      await executeQuery([
        `INSERT INTO members (id, slug, website, portrait) VALUES
          (2, 'eve', 'data:text/html,<p>Opening hours</p>', 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>'),
          (3, 'margot', 'javascript:showHours()', 'javascript:showPortrait()')`,
      ])

      for (const slug of ['eve', 'margot']) {
        // WHEN: a visitor opens the member's page
        await page.goto(`/profiles/${slug}`)

        // THEN (control): the page is the member's, and the badge, the marker
        // and the attachment are drawn
        await expect(page.locator('h1')).toHaveText(slug)
        await expect(page.getByTestId('badge-site')).toContainText('Studio site')
        await expect(page.getByTestId('marker-site')).toContainText('Studio map')
        await expect(page.getByTestId('attachment-portrait')).toContainText('Portrait')

        // THEN: none of them takes its address from the stored value, nor
        // keeps the token as written
        await expect(
          page.locator(
            '[href^="data:"], [src^="data:"], [href^="javascript:"], [src^="javascript:"], [href*="$record"], [src*="$record"]'
          )
        ).toHaveCount(0)
      }
    }
  )

  test(
    'APP-COMPONENTS-PLACEMENT-039: every data component placed anywhere in a card is refused by one validate run, each once, naming where it is placed: inside a container of a board card, in a gallery’s hover overlay and in a carousel card',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: the showroom with the `piece-list` template placed inside a flex
      // in a board card, placed in a gallery's hover overlay beside a list
      // written there, and placed in a carousel card
      const pieceTitle = { type: 'text', element: 'h3', content: '$record.title' }
      const listByRef = { $ref: 'piece-list' }
      const inlineList = PIECE_LIST_TEMPLATE.children[0]
      const showroom = {
        ...labelledCardsApp,
        components: [PIECE_LIST_TEMPLATE],
        pages: [
          {
            name: 'label-board',
            path: '/label-board',
            components: [
              {
                type: 'kanban',
                dataSource: { table: 'pieces' },
                kanbanGroupBy: { field: 'stage' },
                card: { children: [pieceTitle, { type: 'flex', children: [listByRef] }] },
              },
            ],
          },
          {
            name: 'label-gallery',
            path: '/label-gallery',
            components: [
              {
                type: 'gallery',
                dataSource: { table: 'pieces' },
                galleryCard: {
                  children: [pieceTitle],
                  hoverOverlay: { children: [listByRef, inlineList] },
                },
              },
            ],
          },
          {
            name: 'label-carousel',
            path: '/label-carousel',
            components: [
              {
                type: 'carousel',
                dataSource: { table: 'pieces' },
                galleryCard: { children: [pieceTitle, listByRef] },
              },
            ],
          },
        ],
      }

      // WHEN: `sovrium validate` reads the showroom
      const { exitCode, stderr } = await validateConfig(showroom)

      // THEN: it is refused
      expect(exitCode, stderr).toBe(1)

      // AND: one run names each of the four placements, once, with where it
      // is: one in the board card's container, two in the gallery's hover
      // overlay, one in the carousel card
      const placements = [
        'pages[0].components[0].card.children[1].children[0] places template "piece-list", which holds',
        'pages[1].components[0].galleryCard.hoverOverlay.children[0] places template "piece-list", which holds',
        'pages[1].components[0].galleryCard.hoverOverlay.children[1] is',
        'pages[2].components[0].galleryCard.children[1] places template "piece-list", which holds',
      ]
      const refusals = stderr.split('\n').filter((line) => line.includes('a data component'))
      expect(refusals, stderr).toHaveLength(4)
      for (const placement of placements) {
        expect(refusals.map((line) => line.trim())).toContain(
          `${placement} a data component (\`list\`): a card draws only components bound to its record. Place the \`list\` on the page instead.`
        )
      }

      // WHEN (control): every card keeps its title only
      const titlesOnly = await validateConfig({
        ...showroom,
        pages: [boardCardApp([pieceTitle], []).pages[0], galleryCardApp([pieceTitle], []).pages[0]],
      })

      // THEN: the showroom validates
      expect(titlesOnly.exitCode, titlesOnly.stderr).toBe(0)
    }
  )
})
