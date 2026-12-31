/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the reach of `density.controls: scaled`, control by control.
 *
 * Source story: docs/user-stories/as-developer/design/design-key-control-reach.md
 *   → US-DESIGN-DESIGN-KEY-CONTROL-REACH
 *
 * `design-key.spec.ts` (APP-DESIGN-036 … -046) pins every control drawn with a button,
 * field or menu recipe. These are the others a page draws: the sidebar's fold control
 * and the chevron that unfolds an entry, a sign-in form's fields, a data grid's sort
 * buttons, checkboxes and cell links, a breadcrumb's links, a switch, and the label of
 * the small buttons an assistant's composer draws.
 *
 * Every criterion reads the same page twice: with the controls fixed (the
 * control, so a reading at or above 44px can only come from the ladder), then
 * with the ladder sizing them at cozy (48px ordinary controls, 44px small ones,
 * 17px body text, 15px secondary text).
 *
 * The size a control reaches is read as its HIT AREA: the extent around its
 * centre over which a press still lands on it (on the control, inside it, or
 * on a label wrapping it). A control may reach 44px by growing its box or by a
 * larger target around an unchanged look; both are what a finger needs, and
 * the spec does not choose between them.
 */

/** The ladder an app opting into scaled controls declares (as in `design-key.spec.ts`). */
const SCALED_DENSITY_STEPS = {
  compact: { rowY: '5px', controlH: '40px', buttonH: '36px', gap: '7px', text: '11px' },
  cozy: { rowY: '12px', controlH: '48px', buttonH: '44px', gap: '8px', text: '15px' },
  roomy: { rowY: '16px', controlH: '56px', buttonH: '48px', gap: '16px', text: '17px' },
} as const

/** Body text 17px on 26px, secondary text 15px on 22px. */
const SCALED_TYPE_STEPS = {
  body: { size: '17px', lineHeight: 1.53 },
  bodySmall: { size: '15px', lineHeight: 1.47 },
} as const

/** A buying desk's suppliers, two of them with a website. */
const SUPPLIER_TABLES = [
  {
    id: 1,
    name: 'suppliers',
    fields: [
      { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
      { id: 2, name: 'website', type: 'url' as const },
    ],
    permissions: {
      create: 'all' as const,
      read: 'all' as const,
      update: 'all' as const,
      delete: 'all' as const,
    },
  },
]

const SEED_SUPPLIERS =
  "INSERT INTO suppliers (name, website) VALUES ('Moulin Bertrand', 'https://moulin-bertrand.example'), ('Laiterie du Val', 'https://laiterie-du-val.example')"

/**
 * The buying desk's suppliers page: a sidebar that folds, whose Suppliers entry
 * unfolds to its kinds; a breadcrumb; a sign-in form; a switch; the suppliers
 * grid with row selection; and
 * the buying assistant's chat, whose composer draws a Send button.
 */
const BUYING_DESK = [
  {
    type: 'sidebar' as const,
    collapsible: 'icon' as const,
    trigger: { label: 'Toggle navigation' },
    groups: [
      {
        label: 'Buying',
        items: [
          {
            label: 'Suppliers',
            href: '/buying/suppliers',
            children: [
              { label: 'Bakeries', href: '/buying/suppliers?kind=bakery' },
              { label: 'Dairies', href: '/buying/suppliers?kind=dairy' },
            ],
          },
        ],
      },
    ],
  },
  {
    // Clears the sidebar, which stands fixed against the page's left edge
    type: 'container' as const,
    props: { className: 'flex flex-col items-start gap-6 pl-72' },
    children: [
      {
        type: 'breadcrumb' as const,
        props: { id: 'desk-trail' },
        derive: 'path' as const,
        labels: { buying: 'Buying', suppliers: 'Suppliers' },
      },
      {
        type: 'form' as const,
        props: { id: 'sign-in-form' },
        action: { type: 'auth' as const, method: 'login' as const, strategy: 'email' as const },
      },
      {
        type: 'switch' as const,
        props: { id: 'show-archived', 'aria-label': 'Show archived suppliers' },
      },
      {
        type: 'table' as const,
        props: { 'data-testid': 'supplier-grid' },
        dataSource: { table: 'suppliers' },
        columns: [
          { field: 'name', label: 'Supplier' },
          { field: 'website', label: 'Website' },
        ],
        selection: { mode: 'multiple' as const },
      },
      { type: 'ai-chat' as const, agent: 'buying-assistant' },
    ],
  },
]

/**
 * The orders page's toolbar (APP-DESIGN-053): a search box sized the way the
 * data-table toolbar block sizes it, its own `h-8` included, then a select, in
 * one row that wraps on a narrow screen. The grid under it gathers its options
 * into a toolbar View menu (APP-DESIGN-061), which it keeps while the website
 * column waits behind it.
 */
const ORDERS_TOOLBAR = [
  {
    type: 'container' as const,
    props: { 'data-testid': 'orders-toolbar', className: 'flex flex-wrap items-center gap-2' },
    children: [
      {
        type: 'search-input' as const,
        placeholder: 'Find an order',
        publishes: { bindTo: 'orders-filter', param: 'q' },
        props: { 'aria-label': 'Find an order', className: 'h-8 w-full sm:w-[150px] lg:w-[250px]' },
      },
      {
        type: 'select' as const,
        props: { id: 'supplier-filter', label: 'Supplier' },
        options: [
          { label: 'All suppliers', value: 'all' },
          { label: 'Moulin Bertrand', value: 'moulin' },
        ],
      },
    ],
  },
  {
    type: 'table' as const,
    dataSource: { table: 'suppliers', bindTo: 'orders-filter', sharedFilter: {} },
    columns: [
      { field: 'name', label: 'Supplier' },
      { field: 'website', label: 'Website', visible: 'hidden' as const },
    ],
    viewOptions: 'toolbar' as const,
  },
]

/**
 * The supplier desk (APP-DESIGN-054 … -057): the suppliers grid, its row
 * actions gathered in one menu per row, each row opening the supplier in a
 * record sheet that steps through the grid. The sheet declares nothing of its
 * own: its header (Previous, Next, More actions, Close), the More actions
 * menu (Copy link first), its tabs, its footer and its delete question are the
 * ones the engine draws.
 */
const SUPPLIER_DESK = [
  {
    type: 'table' as const,
    props: { 'aria-label': 'Supplier desk' },
    dataSource: { table: 'suppliers' },
    columns: [
      { field: 'name', label: 'Supplier' },
      {
        type: 'actions' as const,
        label: 'Actions',
        actions: [
          {
            label: 'Duplicate',
            action: {
              type: 'fetch' as const,
              url: '/api/tables/suppliers/records',
              method: 'POST' as const,
              body: { fields: { name: '$record.name' } },
            },
          },
        ],
      },
    ],
    rowActions: { display: 'menu' as const },
    onRowClick: { action: 'openSheet' as const, component: 'supplier-sheet' },
  },
  {
    type: 'sheet' as const,
    id: 'supplier-sheet',
    dataSource: { table: 'suppliers' },
    navigation: { siblings: true },
  },
]

/**
 * The suppliers read as items at every width (APP-DESIGN-058): one line per
 * supplier, each opening the supplier's sheet.
 */
const SUPPLIER_LIST = [
  {
    type: 'table' as const,
    props: { 'aria-label': 'Suppliers' },
    dataSource: { table: 'suppliers' },
    phoneLayout: 'rows-always' as const,
    columns: [{ field: 'name', label: 'Supplier' }],
    onRowClick: { action: 'openSheet' as const, component: 'supplier-list-sheet' },
  },
  { type: 'sheet' as const, id: 'supplier-list-sheet', dataSource: { table: 'suppliers' } },
]

/** The buying desk, its controls fixed or sized by the ladder at cozy. */
const buyingDeskApp = (name: string, controls: 'fixed' | 'scaled') =>
  ({
    name,
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    agents: [
      {
        name: 'buying-assistant',
        role: 'member',
        systemPrompt: 'Answer questions about the suppliers of the buying desk.',
      },
    ],
    design: {
      typeScale: { steps: SCALED_TYPE_STEPS },
      density: { controls, default: 'cozy' as const, steps: SCALED_DENSITY_STEPS },
    },
    tables: SUPPLIER_TABLES,
    pages: [
      {
        id: '1',
        name: 'suppliers',
        path: '/buying/suppliers',
        meta: { lang: 'en-GB', title: 'Suppliers', description: 'The buying desk' },
        components: BUYING_DESK,
      },
      {
        id: '2',
        name: 'orders',
        path: '/buying/orders',
        meta: { lang: 'en-GB', title: 'Orders', description: 'The buying desk orders' },
        components: ORDERS_TOOLBAR,
      },
      {
        id: '3',
        name: 'supplier-desk',
        path: '/buying/supplier-desk',
        meta: { lang: 'en-GB', title: 'Supplier desk', description: 'The buying desk suppliers' },
        components: SUPPLIER_DESK,
      },
      {
        id: '4',
        name: 'supplier-list',
        path: '/buying/supplier-list',
        meta: { lang: 'en-GB', title: 'Supplier list', description: 'The suppliers as a list' },
        components: SUPPLIER_LIST,
      },
    ],
  }) as const

/** The buying desk whose suppliers also carry `lead_days`, a whole number (APP-DESIGN-059). */
const leadDaysDeskApp = (name: string, controls: 'fixed' | 'scaled') => {
  const desk = buyingDeskApp(name, controls)
  return {
    ...desk,
    tables: [
      {
        ...SUPPLIER_TABLES[0]!,
        fields: [
          ...SUPPLIER_TABLES[0]!.fields,
          { id: 3, name: 'lead_days', label: 'Lead days', type: 'integer' as const },
        ],
      },
    ],
  }
}

/** Open the suppliers page and wait for the grid to draw its two rows. */
const openBuyingDesk = async (page: Page) => {
  await page.goto('/buying/suppliers')
  const grid = page.getByTestId('supplier-grid')
  await waitForIslandReady(page, '[data-island="table"]')
  await expect(grid.getByText('Moulin Bertrand')).toBeVisible()
  return grid
}

/**
 * A control's hit area: how far around its centre, vertically and
 * horizontally, a press still lands on it, inside it, or on a label wrapping
 * it. Read with `elementFromPoint`, so a target enlarged by a pseudo-element
 * counts as much as a larger box.
 */
const hitArea = async (control: Locator): Promise<{ height: number; width: number }> => {
  await expect(control).toBeVisible()
  await control.scrollIntoViewIfNeeded()
  return control.evaluate((element) => {
    const box = element.getBoundingClientRect()
    const centreX = box.left + box.width / 2
    const centreY = box.top + box.height / 2
    const lands = (x: number, y: number): boolean => {
      const hit = document.elementFromPoint(x, y)
      if (hit === null) return false
      if (hit === element || element.contains(hit)) return true
      const label = hit.closest('label')
      return label !== null && label.contains(element)
    }
    const reach = (dx: number, dy: number): number => {
      let step = 0
      while (step < 80 && lands(centreX + dx * (step + 1), centreY + dy * (step + 1))) step += 1
      return step
    }
    return {
      height: reach(0, -1) + reach(0, 1) + 1,
      width: reach(-1, 0) + reach(1, 0) + 1,
    }
  })
}

/** A control's rendered height, rounded to the pixel, and its computed font size. */
const sizeOf = async (control: Locator): Promise<{ height: number; fontSize: string }> => {
  await expect(control).toBeVisible()
  const box = await control.boundingBox()
  const fontSize = await control.evaluate((element) => getComputedStyle(element).fontSize)
  return { height: Math.round(box?.height ?? 0), fontSize }
}

/** The sidebar's fold control and the chevron that unfolds the Suppliers entry. */
const sidebarControls = (page: Page) => ({
  fold: page.locator('[data-slot="sidebar-trigger"]').first(),
  unfold: page
    .getByRole('button', { name: /Suppliers/ })
    .and(page.locator('[data-slot="sidebar-menu-action"]')),
})

/** The height of the grid's first body row, rounded to the pixel. */
const firstRowHeight = async (grid: Locator): Promise<number> => {
  const row = grid.locator('[data-slot="table-body"] [data-slot="table-row"]').first()
  await expect(row).toBeVisible()
  return Math.round((await row.boundingBox())?.height ?? 0)
}

/** The grid's first sort button, its select-all and first row checkboxes, and a cell link. */
const gridControls = (grid: Locator) => ({
  sort: grid.getByRole('columnheader', { name: /Supplier/ }).getByRole('button'),
  selectAll: grid.getByRole('checkbox', { name: 'Select all rows' }),
  selectRow: grid.getByRole('checkbox', { name: 'Select row 1' }),
  link: grid.getByRole('link', { name: /moulin-bertrand/ }),
})

/** The sign-in form's two fields. */
const signInFields = (page: Page) => ({
  email: page.locator('#sign-in-form input[type="email"]'),
  password: page.locator('#sign-in-form input[type="password"]'),
})

/** The trail's link to the Buying section. */
const trailParent = (page: Page) =>
  page.locator('#desk-trail').getByRole('link', { name: 'Buying' })

/** The "Show archived suppliers" switch. */
const archivedSwitch = (page: Page) => page.getByRole('switch', { name: 'Show archived suppliers' })

/** The assistant composer's Send button. */
const sendButton = (page: Page) => page.getByRole('button', { name: 'Send', exact: true })

/** Open the supplier desk at a laptop width and open Moulin Bertrand in its sheet. */
const openSupplierSheet = async (page: Page): Promise<Locator> => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/buying/supplier-desk')
  await waitForIslandReady(page, '[data-island="table"]')
  await page.getByRole('gridcell', { name: 'Moulin Bertrand', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: 'Moulin Bertrand' })
  await expect(sheet.getByRole('textbox', { name: /name/i }).first()).toHaveValue('Moulin Bertrand')
  return sheet
}

/**
 * The sheet's own controls as it opens on the grid's first supplier: the
 * header's Next, More actions and Close (Copy link now sits in the More actions
 * menu, measured with its items by -056; Previous is off on the first record,
 * so it is read once Next has stepped, by `stepToNext`), its Details tab, and
 * the footer's Save, alone while the record holds what it loaded.
 */
const sheetControls = (sheet: Locator) => ({
  next: sheet.getByRole('button', { name: 'Next', exact: true }),
  moreActions: sheet.getByRole('button', { name: 'More actions', exact: true }),
  close: sheet.locator('button[aria-label="Close"]').first(),
  details: sheet.getByRole('tab', { name: 'Details', exact: true }),
  save: sheet.getByRole('button', { name: 'Save', exact: true }),
})

/**
 * Press the sheet's Next, which steps from Moulin Bertrand to Laiterie du Val,
 * and return the sheet now showing it with its Previous, on from there.
 */
const stepToNext = async (
  page: Page,
  sheet: Locator
): Promise<{ readonly sheet: Locator; readonly previous: Locator }> => {
  await sheetControls(sheet).next.click()
  const next = page.getByRole('dialog', { name: 'Laiterie du Val' })
  const previous = next.getByRole('button', { name: 'Previous', exact: true })
  await expect(previous).toBeEnabled()
  return { sheet: next, previous }
}

/**
 * Edit the opened supplier's name, and return the footer's « Discard changes »,
 * which the footer offers beside Save only once a field is edited.
 */
const discardAfterEdit = async (sheet: Locator): Promise<Locator> => {
  await sheet.getByRole('textbox', { name: /name/i }).first().fill('Moulin Bertrand & Fils')
  const discard = sheet.getByRole('button', { name: 'Discard changes', exact: true })
  await expect(discard).toBeVisible()
  return discard
}

/** Open the supplier list at a laptop width and return Moulin Bertrand's item open target. */
const openSupplierItem = async (page: Page): Promise<Locator> => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/buying/supplier-list')
  await waitForIslandReady(page, '[data-island="table"]')
  return page
    .locator('[data-table-phone-row]')
    .filter({ hasText: 'Moulin Bertrand' })
    .locator('[data-table-phone-row-open]')
}

/** The grid's row-actions trigger on Moulin Bertrand's row. */
const rowActionsTrigger = (page: Page) =>
  page.getByRole('button', { name: 'Actions for Moulin Bertrand', exact: true })

/**
 * The orders toolbar on a phone: the search box's wrapper and the field inside
 * it, and the select that follows, each as a box.
 */
const measureOrdersToolbar = async (page: Page) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/buying/orders')
  const toolbar = page.getByTestId('orders-toolbar')
  const field = toolbar.getByRole('searchbox', { name: 'Find an order' })
  await expect(field).toBeVisible()
  const wrapper = toolbar.locator('[data-slot="search-input"]')
  const next = toolbar.locator('[data-slot="select-trigger"], select').first()
  await expect(next).toBeVisible()
  const [wrapperBox, fieldBox, nextBox] = await Promise.all([
    wrapper.boundingBox(),
    field.boundingBox(),
    next.boundingBox(),
  ])
  const fieldBottom = (fieldBox?.y ?? 0) + (fieldBox?.height ?? 0)
  return {
    wrapperHeight: Math.round(wrapperBox?.height ?? 0),
    fieldHeight: Math.round(fieldBox?.height ?? 0),
    overlap: Math.max(0, Math.round(fieldBottom - (nextBox?.y ?? 0))),
  }
}

/**
 * The orders page at a laptop width: the search box's field and the grid's
 * toolbar View trigger, each one's height, and the trigger's label size.
 */
const measureOrdersViewTrigger = async (page: Page) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/buying/orders')
  await waitForIslandReady(page, '[data-island="table"]')
  const field = page.getByRole('searchbox', { name: 'Find an order' })
  const view = page.getByRole('button', { name: 'View', exact: true })
  await expect(view).toBeVisible()
  const { height, fontSize } = await sizeOf(view)
  return {
    fieldHeight: Math.round((await field.boundingBox())?.height ?? 0),
    viewHeight: height,
    viewFontSize: fontSize,
  }
}

test.describe('US-DESIGN-DESIGN-KEY-CONTROL-REACH: every control a page draws follows the scale', () => {
  test(
    "APP-DESIGN-047: should give a folding sidebar's fold control and an entry's unfold chevron a hit area at least `buttonH` square under `density.controls: scaled`, and leave them as drawn when controls are fixed",
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a buying desk whose sidebar folds to icons, and whose Suppliers
      // entry unfolds to its kinds

      // WHEN: the desk keeps its controls fixed (the control)
      await startServerWithSchema(buyingDeskApp('buying-desk-fixed-sidebar', 'fixed'))
      await executeQuery(SEED_SUPPLIERS)
      await openBuyingDesk(page)

      // THEN: both are drawn under 44px, so a reading at or above it can only
      // come from the ladder
      const fixed = sidebarControls(page)
      expect((await hitArea(fixed.fold)).height).toBeLessThan(44)
      expect((await hitArea(fixed.unfold)).height).toBeLessThan(44)

      // WHEN: the same desk asks its ladder to size the controls, at cozy
      // (44px small buttons)
      await startServerWithSchema(buyingDeskApp('buying-desk-scaled-sidebar', 'scaled'), {
        freshDatabase: true,
      })
      await executeQuery(SEED_SUPPLIERS)
      await openBuyingDesk(page)

      // THEN: the fold control and the chevron can each be hit over a 44px square
      const scaled = sidebarControls(page)
      for (const [name, control] of Object.entries(scaled)) {
        const area = await hitArea(control)
        expect(area.height, `${name}: height`).toBeGreaterThanOrEqual(44)
        expect(area.width, `${name}: width`).toBeGreaterThanOrEqual(44)
      }
    }
  )

  test(
    "APP-DESIGN-048: should draw a sign-in form's email and password fields `controlH` high with their text at the `body` step under `density.controls: scaled`, like its Sign in button, and at their built-in size when controls are fixed",
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a buying desk drawing a sign-in form
      // WHEN: the desk keeps its controls fixed (the control)
      await startServerWithSchema(buyingDeskApp('buying-desk-fixed-sign-in', 'fixed'))
      await executeQuery(SEED_SUPPLIERS)
      await openBuyingDesk(page)

      // THEN: both fields keep the built-in height, under 44px
      for (const field of Object.values(signInFields(page))) {
        expect((await sizeOf(field)).height).toBeLessThan(44)
      }

      // WHEN: the same desk asks its ladder to size the controls, at cozy (48px)
      await startServerWithSchema(buyingDeskApp('buying-desk-scaled-sign-in', 'scaled'), {
        freshDatabase: true,
      })
      await executeQuery(SEED_SUPPLIERS)
      await openBuyingDesk(page)

      // THEN: both fields are 48px with their text at the 17px body step, the
      // height and size the form's Sign in button is already drawn at
      for (const [name, field] of Object.entries(signInFields(page))) {
        expect(await sizeOf(field), name).toEqual({ height: 48, fontSize: '17px' })
      }
      expect(await sizeOf(page.locator('#sign-in-form button[type="submit"]'))).toEqual({
        height: 48,
        fontSize: '17px',
      })
    }
  )

  test(
    "APP-DESIGN-049: should give a data grid's sort buttons, its select-all and row checkboxes and the links in its cells a hit area at least `buttonH` high, the checkboxes at least `buttonH` wide, its rows growing to at least `buttonH` to hold them, under `density.controls: scaled`, and leave them as drawn when controls are fixed",
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the buying desk's suppliers grid, two suppliers with a website,
      // rows selectable, no `rowHeight` declared (the 36px `short` row)

      // WHEN: the desk keeps its controls fixed (the control)
      await startServerWithSchema(buyingDeskApp('buying-desk-fixed-grid', 'fixed'))
      await executeQuery(SEED_SUPPLIERS)
      const fixedGrid = await openBuyingDesk(page)

      // THEN: each is drawn under 44px high, in a 36px row
      for (const [name, control] of Object.entries(gridControls(fixedGrid))) {
        expect((await hitArea(control)).height, name).toBeLessThan(44)
      }
      expect(await firstRowHeight(fixedGrid)).toBe(36)

      // WHEN: the same desk asks its ladder to size the controls, at cozy
      await startServerWithSchema(buyingDeskApp('buying-desk-scaled-grid', 'scaled'), {
        freshDatabase: true,
      })
      await executeQuery(SEED_SUPPLIERS)
      const scaledGrid = await openBuyingDesk(page)

      // THEN: each row grows to hold a 44px target: a row's cells clip what
      // they hold, so a row shorter than `buttonH` would cut the reach of the
      // checkbox and the link it carries (DEC-1689 point 12)
      expect(await firstRowHeight(scaledGrid)).toBeGreaterThanOrEqual(44)

      // AND: each can be hit over 44px of height, and a checkbox over a 44px
      // square, so a reader sorts, selects and follows a link without aiming
      const controls = gridControls(scaledGrid)
      for (const [name, control] of Object.entries(controls)) {
        expect((await hitArea(control)).height, `${name}: height`).toBeGreaterThanOrEqual(44)
      }
      for (const checkbox of [controls.selectAll, controls.selectRow]) {
        expect((await hitArea(checkbox)).width).toBeGreaterThanOrEqual(44)
      }

      // AND: pressing the larger target still does what the control does
      await controls.selectRow.click()
      await expect(controls.selectRow).toBeChecked()
    }
  )

  test(
    "APP-DESIGN-050: should give a breadcrumb's links a hit area at least `buttonH` high under `density.controls: scaled`, and leave them as drawn when controls are fixed",
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the buying desk's trail, Buying › Suppliers, derived from the path
      // WHEN: the desk keeps its controls fixed (the control)
      await startServerWithSchema(buyingDeskApp('buying-desk-fixed-trail', 'fixed'))
      await executeQuery(SEED_SUPPLIERS)
      await openBuyingDesk(page)

      // THEN: the link to Buying is drawn under 44px high
      expect((await hitArea(trailParent(page))).height).toBeLessThan(44)

      // WHEN: the same desk asks its ladder to size the controls, at cozy
      await startServerWithSchema(buyingDeskApp('buying-desk-scaled-trail', 'scaled'), {
        freshDatabase: true,
      })
      await executeQuery(SEED_SUPPLIERS)
      await openBuyingDesk(page)

      // THEN: it can be hit over 44px of height
      expect((await hitArea(trailParent(page))).height).toBeGreaterThanOrEqual(44)
    }
  )

  test(
    'APP-DESIGN-051: should give a switch a hit area at least `buttonH` high under `density.controls: scaled`, still turning on when pressed, and leave it as drawn when controls are fixed',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the buying desk's "Show archived suppliers" switch
      // WHEN: the desk keeps its controls fixed (the control)
      await startServerWithSchema(buyingDeskApp('buying-desk-fixed-switch', 'fixed'))
      await executeQuery(SEED_SUPPLIERS)
      await openBuyingDesk(page)

      // THEN: the switch is drawn under 44px high
      expect((await hitArea(archivedSwitch(page))).height).toBeLessThan(44)

      // WHEN: the same desk asks its ladder to size the controls, at cozy
      await startServerWithSchema(buyingDeskApp('buying-desk-scaled-switch', 'scaled'), {
        freshDatabase: true,
      })
      await executeQuery(SEED_SUPPLIERS)
      await openBuyingDesk(page)

      // THEN: it can be hit over 44px of height, and a press turns it on
      expect((await hitArea(archivedSwitch(page))).height).toBeGreaterThanOrEqual(44)
      await archivedSwitch(page).click()
      await expect(archivedSwitch(page)).toBeChecked()
    }
  )

  test(
    "APP-DESIGN-052: should draw the label of the small buttons an assistant's composer draws, Send among them, at the `bodySmall` step under `density.controls: scaled`, as every small button's label is, and at its built-in size when controls are fixed",
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the buying desk's assistant, opened by a signed-in buyer
      // WHEN: the desk keeps its controls fixed (the control)
      await startServerWithSchema(buyingDeskApp('buying-desk-fixed-assistant', 'fixed'))
      await executeQuery(SEED_SUPPLIERS)
      await createAuthenticatedUser({ email: 'ines@buying-desk.example', name: 'Inès Garnier' })
      await openBuyingDesk(page)
      await waitForIslandReady(page, '[data-island="ai-chat"]')

      // THEN: Send keeps its built-in label, under the 15px secondary step
      expect(parseFloat((await sizeOf(sendButton(page))).fontSize)).toBeLessThan(15)

      // WHEN: the same desk asks its ladder to size the controls, at cozy
      await startServerWithSchema(buyingDeskApp('buying-desk-scaled-assistant', 'scaled'), {
        freshDatabase: true,
      })
      await executeQuery(SEED_SUPPLIERS)
      await createAuthenticatedUser({ email: 'ines@buying-desk.example', name: 'Inès Garnier' })
      await openBuyingDesk(page)
      await waitForIslandReady(page, '[data-island="ai-chat"]')

      // THEN: its label reads at the 15px secondary step, as a small button's does
      expect((await sizeOf(sendButton(page))).fontSize).toBe('15px')
    }
  )

  test(
    "APP-DESIGN-053: should draw a search box's wrapper as tall as the field it holds under `density.controls: scaled`, even when an author class gave the wrapper a height, so the next item of a wrapping row never covers the field, and leave it as drawn when controls are fixed",
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the orders toolbar, a search box carrying `h-8` and a select, on a phone

      // WHEN: the desk keeps its controls fixed (the control)
      await startServerWithSchema(buyingDeskApp('buying-desk-fixed-search', 'fixed'))
      const fixed = await measureOrdersToolbar(page)

      // THEN: the wrapper and its field are one height, and nothing covers the field
      expect(fixed.wrapperHeight).toBe(fixed.fieldHeight)
      expect(fixed.overlap).toBe(0)

      // WHEN: the same desk asks its ladder to size the controls, at cozy (48px)
      await startServerWithSchema(buyingDeskApp('buying-desk-scaled-search', 'scaled'), {
        freshDatabase: true,
      })
      const scaled = await measureOrdersToolbar(page)

      // THEN: the field is 48px and its wrapper as tall, and the select that
      // wraps under it starts below the field rather than over it
      expect(scaled.fieldHeight).toBe(48)
      expect(scaled.wrapperHeight).toBe(scaled.fieldHeight)
      expect(scaled.overlap).toBe(0)
    }
  )

  test(
    "APP-DESIGN-054: should give a record sheet's header controls (Previous, Next, More actions, Close), its tabs, its footer's Save and the Discard changes it offers once a field is edited a hit area at least `buttonH` high under `density.controls: scaled`, and leave them as drawn when controls are fixed",
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the supplier desk, whose rows open a supplier in the engine's
      // record sheet, stepping through the grid

      // WHEN: the desk keeps its controls fixed (the control) and Moulin
      // Bertrand is opened
      await startServerWithSchema(buyingDeskApp('buying-desk-fixed-sheet', 'fixed'))
      await executeQuery(SEED_SUPPLIERS)
      const fixedSheet = await openSupplierSheet(page)

      // THEN: each control is drawn under 44px high
      for (const [name, control] of Object.entries(sheetControls(fixedSheet))) {
        expect((await hitArea(control)).height, name).toBeLessThan(44)
      }

      // AND: so are Previous, once Next has stepped to the second supplier,
      // and the Discard changes the footer offers once its name is edited
      const fixedNext = await stepToNext(page, fixedSheet)
      expect((await hitArea(fixedNext.previous)).height).toBeLessThan(44)
      expect((await hitArea(await discardAfterEdit(fixedNext.sheet))).height).toBeLessThan(44)

      // WHEN: the same desk asks its ladder to size the controls, at cozy
      await startServerWithSchema(buyingDeskApp('buying-desk-scaled-sheet', 'scaled'), {
        freshDatabase: true,
      })
      await executeQuery(SEED_SUPPLIERS)
      const scaledSheet = await openSupplierSheet(page)

      // THEN: each can be hit over 44px of height, as the page's own buttons can
      for (const [name, control] of Object.entries(sheetControls(scaledSheet))) {
        expect((await hitArea(control)).height, name).toBeGreaterThanOrEqual(44)
      }

      // AND: the larger Next still steps to the next supplier, whose
      // Previous is as large
      const { sheet: nextSheet, previous } = await stepToNext(page, scaledSheet)
      expect((await hitArea(previous)).height).toBeGreaterThanOrEqual(44)

      // AND: once its name is edited, the footer's Discard changes is as
      // large, and still drops the edit as it closes the sheet
      const discard = await discardAfterEdit(nextSheet)
      expect((await hitArea(discard)).height).toBeGreaterThanOrEqual(44)
      await discard.click()
      await expect(nextSheet).toBeHidden()
      const rows = await executeQuery("SELECT name FROM suppliers WHERE name = 'Laiterie du Val'")
      expect(rows.rows).toHaveLength(1)
    }
  )

  test(
    "APP-DESIGN-055: should draw the word Close beside the icon of a record sheet's close button under `density.controls: scaled`, still closing the sheet, and leave the icon alone when controls are fixed",
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the supplier desk's record sheet
      // WHEN: the desk keeps its controls fixed (the control)
      await startServerWithSchema(buyingDeskApp('buying-desk-fixed-close', 'fixed'))
      await executeQuery(SEED_SUPPLIERS)
      const fixedSheet = await openSupplierSheet(page)

      // THEN: the close button is an icon named Close, showing no word
      const fixedClose = sheetControls(fixedSheet).close
      await expect(fixedClose).toBeVisible()
      expect((await fixedClose.innerText()).trim()).toBe('')

      // WHEN: the same desk asks its ladder to size the controls, at cozy
      await startServerWithSchema(buyingDeskApp('buying-desk-scaled-close', 'scaled'), {
        freshDatabase: true,
      })
      await executeQuery(SEED_SUPPLIERS)
      const scaledSheet = await openSupplierSheet(page)

      // THEN: the button shows the word it is named by, beside its icon (read
      // by its own name, as the footer's dismiss button also reads Close)
      const close = sheetControls(scaledSheet).close
      await expect(close).toHaveAccessibleName('Close')
      await expect(close).toHaveText('Close')
      await expect(close.locator('svg')).toHaveCount(1)

      // AND: pressing it closes the sheet
      await close.click()
      await expect(scaledSheet).toBeHidden()
    }
  )

  test(
    "APP-DESIGN-056: should give the items of a record sheet's More actions menu (Copy link, Export as CSV, Delete), and the Cancel and Delete of the question a delete asks, a hit area at least `buttonH` high under `density.controls: scaled`, and leave them as drawn when controls are fixed",
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      /** Open More actions, read its items, then ask to delete and read the question's buttons. */
      const readMenuAndQuestion = async (sheet: Locator) => {
        await sheetControls(sheet).moreActions.click()
        const copyItem = page.getByRole('menuitem', { name: 'Copy link' })
        const exportItem = page.getByRole('menuitem', { name: 'Export as CSV' })
        const deleteItem = page.getByRole('menuitem', { name: 'Delete' })
        const items = [
          await hitArea(copyItem),
          await hitArea(exportItem),
          await hitArea(deleteItem),
        ]
        await deleteItem.click()
        const question = page.getByRole('alertdialog')
        await expect(question).toContainText('Moulin Bertrand')
        const answers = [
          await hitArea(question.getByRole('button', { name: 'Cancel', exact: true })),
          await hitArea(question.getByRole('button', { name: 'Delete', exact: true })),
        ]
        return { items, answers, question }
      }

      // GIVEN: the supplier desk's record sheet, on a supplier the reader may delete
      // WHEN: the desk keeps its controls fixed (the control)
      await startServerWithSchema(buyingDeskApp('buying-desk-fixed-sheet-menu', 'fixed'))
      await executeQuery(SEED_SUPPLIERS)
      await createAuthenticatedUser({ email: 'ines@buying-desk.example', name: 'Inès Garnier' })
      const fixed = await readMenuAndQuestion(await openSupplierSheet(page))

      // THEN: the three items and the two answers are drawn under 44px high
      for (const area of [...fixed.items, ...fixed.answers]) {
        expect(area.height).toBeLessThan(44)
      }

      // WHEN: the same desk asks its ladder to size the controls, at cozy
      await startServerWithSchema(buyingDeskApp('buying-desk-scaled-sheet-menu', 'scaled'), {
        freshDatabase: true,
      })
      await executeQuery(SEED_SUPPLIERS)
      await createAuthenticatedUser({ email: 'ines@buying-desk.example', name: 'Inès Garnier' })
      const scaled = await readMenuAndQuestion(await openSupplierSheet(page))

      // THEN: each can be hit over 44px of height
      for (const area of [...scaled.items, ...scaled.answers]) {
        expect(area.height).toBeGreaterThanOrEqual(44)
      }

      // AND: the larger Cancel still dismisses the question and deletes nothing
      await scaled.question.getByRole('button', { name: 'Cancel', exact: true }).click()
      await expect(scaled.question).toBeHidden()
      const rows = await executeQuery("SELECT name FROM suppliers WHERE name = 'Moulin Bertrand'")
      expect(rows.rows).toHaveLength(1)
    }
  )

  test(
    "APP-DESIGN-057: should draw the word of a grid's row-actions button beside its icon under `density.controls: scaled`, its name still saying which row it acts on, and leave the icon alone when controls are fixed",
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the supplier desk, its row actions gathered in one menu per row
      // under the Actions column
      // WHEN: the desk keeps its controls fixed (the control)
      await startServerWithSchema(buyingDeskApp('buying-desk-fixed-row-menu', 'fixed'))
      await executeQuery(SEED_SUPPLIERS)
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/buying/supplier-desk')
      await waitForIslandReady(page, '[data-island="table"]')

      // THEN: the button is an icon alone, named for its column and its row
      await expect(rowActionsTrigger(page)).toBeVisible()
      expect((await rowActionsTrigger(page).innerText()).trim()).toBe('')

      // WHEN: the same desk asks its ladder to size the controls, at cozy
      await startServerWithSchema(buyingDeskApp('buying-desk-scaled-row-menu', 'scaled'), {
        freshDatabase: true,
      })
      await executeQuery(SEED_SUPPLIERS)
      await page.goto('/buying/supplier-desk')
      await waitForIslandReady(page, '[data-island="table"]')

      // THEN: it shows its column's word beside the icon, and its name still
      // names the row, so the word a reader sees is the start of what is announced
      const trigger = rowActionsTrigger(page)
      await expect(trigger).toHaveText('Actions')
      await expect(trigger.locator('svg')).toHaveCount(1)

      // AND: pressing it opens the row's menu
      await trigger.click()
      await expect(page.getByRole('menuitem', { name: 'Duplicate' })).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-058: should give each item of a grid read as items a hit area at least `buttonH` high under `density.controls: scaled`, still opening its record, and leave it as drawn when controls are fixed',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the suppliers read as items at every width, one line each
      // WHEN: the desk keeps its controls fixed (the control)
      await startServerWithSchema(buyingDeskApp('buying-desk-fixed-items', 'fixed'))
      await executeQuery(SEED_SUPPLIERS)
      const fixedItem = await openSupplierItem(page)

      // THEN: the item is drawn under 44px high
      expect((await hitArea(fixedItem)).height).toBeLessThan(44)

      // WHEN: the same desk asks its ladder to size the controls, at cozy
      await startServerWithSchema(buyingDeskApp('buying-desk-scaled-items', 'scaled'), {
        freshDatabase: true,
      })
      await executeQuery(SEED_SUPPLIERS)
      const item = await openSupplierItem(page)

      // THEN: it can be hit over 44px of height, a fingertip anywhere on the line
      expect((await hitArea(item)).height).toBeGreaterThanOrEqual(44)

      // AND: pressing it still opens the supplier
      await item.click()
      await expect(page.getByRole('dialog', { name: 'Moulin Bertrand' })).toBeVisible()
    }
  )

  test(
    "APP-DESIGN-059: should draw a record sheet's number field at `controlH` under `density.controls: scaled`, as tall as the text field above it, and leave both as drawn when controls are fixed",
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      /** The sheet's Name text field and its Lead days number field, each one's height. */
      const readFields = async (sheet: Locator) => {
        const name = sheet.getByRole('textbox', { name: /name/i }).first()
        const leadDays = sheet.getByRole('spinbutton', { name: /lead days/i })
        await expect(leadDays).toHaveValue('5')
        return {
          name: Math.round((await name.boundingBox())?.height ?? 0),
          leadDays: Math.round((await leadDays.boundingBox())?.height ?? 0),
        }
      }

      // GIVEN: the supplier desk, whose suppliers carry a whole-number field,
      // the days a delivery takes
      // WHEN: the desk keeps its controls fixed (the control)
      await startServerWithSchema(leadDaysDeskApp('buying-desk-fixed-number', 'fixed'))
      await executeQuery(SEED_SUPPLIERS)
      await executeQuery("UPDATE suppliers SET lead_days = 5 WHERE name = 'Moulin Bertrand'")
      const fixed = await readFields(await openSupplierSheet(page))

      // THEN: both fields are drawn at the same built-in height
      expect(fixed.leadDays).toBe(fixed.name)

      // WHEN: the same desk asks its ladder to size the controls, at cozy (48px)
      await startServerWithSchema(leadDaysDeskApp('buying-desk-scaled-number', 'scaled'), {
        freshDatabase: true,
      })
      await executeQuery(SEED_SUPPLIERS)
      await executeQuery("UPDATE suppliers SET lead_days = 5 WHERE name = 'Moulin Bertrand'")
      const scaled = await readFields(await openSupplierSheet(page))

      // THEN: the number field follows the ladder as the text field does
      expect(scaled.name).toBe(48)
      expect(scaled.leadDays).toBe(48)
    }
  )

  test(
    "APP-DESIGN-061: should draw a grid's toolbar View trigger `controlH` high under `density.controls: scaled`, level with a search box, its label at the `bodySmall` step, and at the toolbar's 32px, level with the search box too, when controls are fixed",
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the orders page, a search box carrying the toolbar's `h-8` above
      // the suppliers grid, whose options sit in a toolbar View menu

      // WHEN: the desk keeps its controls fixed (the control)
      await startServerWithSchema(buyingDeskApp('buying-desk-fixed-view-trigger', 'fixed'))
      await executeQuery(SEED_SUPPLIERS)
      const fixed = await measureOrdersViewTrigger(page)

      // THEN: the View trigger is a toolbar control, 32px like the search box,
      // with the small button's 12.8px label
      expect(fixed).toEqual({ fieldHeight: 32, viewHeight: 32, viewFontSize: '12.8px' })

      // WHEN: the same desk asks its ladder to size the controls, at cozy
      // (48px ordinary controls, 44px small ones)
      await startServerWithSchema(buyingDeskApp('buying-desk-scaled-view-trigger', 'scaled'), {
        freshDatabase: true,
      })
      await executeQuery(SEED_SUPPLIERS)
      const scaled = await measureOrdersViewTrigger(page)

      // THEN: the View trigger stands level with the 48px search box rather
      // than above it, its label at the 15px secondary step
      expect(scaled).toEqual({ fieldHeight: 48, viewHeight: 48, viewFontSize: '15px' })
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — the file's ONE regression, walking every
  // criterion above. Two boots: the desk with its controls fixed, then scaled.
  // ==========================================================================
  test(
    'APP-DESIGN-CONTROL-REACH-REGRESSION: a page whose ladder sizes its controls draws every control it holds at the scale',
    { tag: ['@regression', '@domain:design'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      await test.step('Setup: the buying desk with its controls fixed', async () => {
        await startServerWithSchema(buyingDeskApp('buying-desk-fixed-regression', 'fixed'))
        await executeQuery(SEED_SUPPLIERS)
      })

      await test.step('APP-DESIGN-047, -049: under fixed controls the sidebar and grid controls stay as drawn', async () => {
        const grid = await openBuyingDesk(page)
        const { fold, unfold } = sidebarControls(page)
        for (const control of [fold, unfold, ...Object.values(gridControls(grid))]) {
          expect((await hitArea(control)).height).toBeLessThan(44)
        }
      })

      await test.step('APP-DESIGN-058: under fixed controls an item stays as drawn, under 44px', async () => {
        expect((await hitArea(await openSupplierItem(page))).height).toBeLessThan(44)
      })

      await test.step("APP-DESIGN-061: under fixed controls the toolbar's View trigger is 32px, level with the search box", async () => {
        expect(await measureOrdersViewTrigger(page)).toEqual({
          fieldHeight: 32,
          viewHeight: 32,
          viewFontSize: '12.8px',
        })
      })

      await test.step('Setup: the same desk with its ladder sizing the controls', async () => {
        await startServerWithSchema(buyingDeskApp('buying-desk-scaled-regression', 'scaled'), {
          freshDatabase: true,
        })
        await executeQuery(SEED_SUPPLIERS)
      })

      await test.step("APP-DESIGN-047: the sidebar's fold control and unfold chevron are 44px targets", async () => {
        await openBuyingDesk(page)
        for (const control of Object.values(sidebarControls(page))) {
          expect((await hitArea(control)).height).toBeGreaterThanOrEqual(44)
        }
      })

      await test.step("APP-DESIGN-048: the sign-in form's fields are 48px at the body step", async () => {
        expect(await sizeOf(page.locator('#sign-in-form input[type="email"]'))).toEqual({
          height: 48,
          fontSize: '17px',
        })
      })

      await test.step("APP-DESIGN-049: the grid's sort button, checkboxes and cell link are 44px targets, in rows at least 44px tall", async () => {
        const grid = await openBuyingDesk(page)
        expect(await firstRowHeight(grid)).toBeGreaterThanOrEqual(44)
        for (const control of Object.values(gridControls(grid))) {
          expect((await hitArea(control)).height).toBeGreaterThanOrEqual(44)
        }
      })

      await test.step('APP-DESIGN-050: the breadcrumb link is a 44px target', async () => {
        const link = page.locator('#desk-trail').getByRole('link', { name: 'Buying' })
        expect((await hitArea(link)).height).toBeGreaterThanOrEqual(44)
      })

      await test.step('APP-DESIGN-051: the switch is a 44px target', async () => {
        const toggle = page.getByRole('switch', { name: 'Show archived suppliers' })
        expect((await hitArea(toggle)).height).toBeGreaterThanOrEqual(44)
      })

      await test.step("APP-DESIGN-052: the assistant's Send label is at the secondary step", async () => {
        await createAuthenticatedUser({ email: 'ines@buying-desk.example', name: 'Inès Garnier' })
        await openBuyingDesk(page)
        await waitForIslandReady(page, '[data-island="ai-chat"]')
        const send = page.getByRole('button', { name: 'Send', exact: true })
        expect((await sizeOf(send)).fontSize).toBe('15px')
      })

      await test.step("APP-DESIGN-053: a search box's wrapper is as tall as its field, nothing wrapped over it", async () => {
        const toolbar = await measureOrdersToolbar(page)
        expect(toolbar.fieldHeight).toBe(48)
        expect(toolbar.wrapperHeight).toBe(toolbar.fieldHeight)
        expect(toolbar.overlap).toBe(0)
      })

      await test.step("APP-DESIGN-061: the toolbar's View trigger is 48px, level with the search box, its label at the secondary step", async () => {
        expect(await measureOrdersViewTrigger(page)).toEqual({
          fieldHeight: 48,
          viewHeight: 48,
          viewFontSize: '15px',
        })
      })

      await test.step("APP-DESIGN-057: the grid's row-actions button shows its column's word", async () => {
        await page.setViewportSize({ width: 1280, height: 800 })
        await page.goto('/buying/supplier-desk')
        await waitForIslandReady(page, '[data-island="table"]')
        await expect(rowActionsTrigger(page)).toHaveText('Actions')
      })

      await test.step("APP-DESIGN-054 + APP-DESIGN-055: the record sheet's controls are 44px targets and its close button shows Close", async () => {
        const sheet = await openSupplierSheet(page)
        for (const [name, control] of Object.entries(sheetControls(sheet))) {
          expect((await hitArea(control)).height, name).toBeGreaterThanOrEqual(44)
        }
        const close = sheetControls(sheet).close
        await expect(close).toHaveText('Close')
        await close.click()
        await expect(sheet).toBeHidden()
        const stepped = await stepToNext(page, await openSupplierSheet(page))
        expect((await hitArea(stepped.previous)).height).toBeGreaterThanOrEqual(44)
        const discard = await discardAfterEdit(stepped.sheet)
        expect((await hitArea(discard)).height).toBeGreaterThanOrEqual(44)
        await discard.click()
        await expect(stepped.sheet).toBeHidden()
      })

      await test.step("APP-DESIGN-056: the sheet's menu items and its delete question's answers are 44px targets", async () => {
        const sheet = await openSupplierSheet(page)
        await sheetControls(sheet).moreActions.click()
        const copyItem = page.getByRole('menuitem', { name: 'Copy link' })
        expect((await hitArea(copyItem)).height).toBeGreaterThanOrEqual(44)
        const deleteItem = page.getByRole('menuitem', { name: 'Delete' })
        expect((await hitArea(deleteItem)).height).toBeGreaterThanOrEqual(44)
        await deleteItem.click()
        const cancel = page
          .getByRole('alertdialog')
          .getByRole('button', { name: 'Cancel', exact: true })
        expect((await hitArea(cancel)).height).toBeGreaterThanOrEqual(44)
        await cancel.click()
        await expect(page.getByRole('alertdialog')).toBeHidden()
      })

      await test.step('APP-DESIGN-058: an item of a grid read as items is a 44px target that opens its record', async () => {
        const item = await openSupplierItem(page)
        expect((await hitArea(item)).height).toBeGreaterThanOrEqual(44)
        await item.click()
        await expect(page.getByRole('dialog', { name: 'Moulin Bertrand' })).toBeVisible()
      })

      await test.step("APP-DESIGN-059: a record sheet's number field is as tall as its text field, fixed and scaled", async () => {
        const readFields = async (sheet: Locator) => {
          const name = sheet.getByRole('textbox', { name: /name/i }).first()
          const leadDays = sheet.getByRole('spinbutton', { name: /lead days/i })
          await expect(leadDays).toHaveValue('5')
          return {
            name: Math.round((await name.boundingBox())?.height ?? 0),
            leadDays: Math.round((await leadDays.boundingBox())?.height ?? 0),
          }
        }
        const seedLeadDays = "UPDATE suppliers SET lead_days = 5 WHERE name = 'Moulin Bertrand'"
        await startServerWithSchema(
          leadDaysDeskApp('buying-desk-fixed-number-regression', 'fixed'),
          {
            freshDatabase: true,
          }
        )
        await executeQuery(SEED_SUPPLIERS)
        await executeQuery(seedLeadDays)
        const fixed = await readFields(await openSupplierSheet(page))
        expect(fixed.leadDays).toBe(fixed.name)

        await startServerWithSchema(
          leadDaysDeskApp('buying-desk-scaled-number-regression', 'scaled'),
          { freshDatabase: true }
        )
        await executeQuery(SEED_SUPPLIERS)
        await executeQuery(seedLeadDays)
        const scaled = await readFields(await openSupplierSheet(page))
        expect(scaled.name).toBe(48)
        expect(scaled.leadDays).toBe(48)
      })
    }
  )
})
