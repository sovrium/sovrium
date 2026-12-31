/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  createTempConfigFile,
  cleanupTempConfigFile,
} from '@/specs/fixtures/cli'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { Locator, Page } from '@playwright/test'

/**
 * E2E Tests for the unified `design` key
 *
 * User Story: US-DESIGN-DESIGN-KEY
 * Source: src/domain/models/app/design/index.ts (the key)
 *         src/domain/models/app/design/design-validation.ts (the cross-key rules)
 *         src/domain/models/app/design/removed-keys.ts (the refusal messages)
 * Decision: DEC-086, DEC-128
 *
 * `design` is the ONE position for the app's design system: every token category
 * as a direct key, plus the principles, voice/tone and usage rules.
 *
 * The contract these specs pin has two halves, and BOTH are load-bearing:
 *
 *   1. A REMOVED spelling is refused with its DESTINATION named. DEC-128
 *      deleted the token block rather than aliasing it, and that trade is only
 *      defensible if the author is told where the value went — a bare "unknown
 *      property" names the offence and not the remedy, and sends a reader to
 *      the published schema to work out that `borderRadius` is now `radius`.
 *   2. A mistake in the key is NAMED, not swallowed. Documenting a colour or a
 *      component that does not exist is refused at decode time with the
 *      offending key quoted back.
 *
 * The `signature` accent is used throughout rather than `primary`: it has no
 * v1 role slot, so it exercises the `--color-*` utility channel with no
 * platform default that could make an assertion pass for the wrong reason. Its
 * value `#6b7f5e` is chromatic (r != g != b), and every value in the v1 neutral
 * ramp is achromatic — so a reading of this exact hex cannot have come from the
 * platform default.
 */

/**
 * The token declaration the compiler must emit for the accent below, in either
 * theme position. Shared by the parity specs so the comparison is against ONE
 * literal rather than two hand-written ones that could drift apart.
 */
const SIGNATURE_DECLARATION = '--color-signature: #6b7f5e'

/** The accent palette, identical in both theme positions. */
const ACCENT_PALETTE = { signature: '#6b7f5e', 'signature-fg': '#4a5c3f' } as const

/** One page rendering the accent, so the token is actually reachable. */
const ACCENT_PAGE = {
  id: '1',
  name: 'home',
  path: '/',
  components: [
    {
      type: 'text' as const,
      element: 'p' as const,
      props: { className: 'text-signature' },
      content: 'Accent eyebrow',
    },
  ],
}

/**
 * An intranet's density ladder, as an author would write it.
 *
 * `compact` restates the platform numbers. `cozy` (9px) and `roomy` (15px) are
 * one pixel off the platform's own 8px and 14px ON PURPOSE: a row padded 9px
 * can only have come from THIS ladder reaching THIS page, never from the
 * platform's always-emitted `[data-density]` blocks.
 */
const INTRANET_DENSITY_STEPS = {
  compact: { rowY: '5px', controlH: '36px', buttonH: '28px', gap: '7px', text: '11px' },
  cozy: { rowY: '9px', controlH: '40px', buttonH: '32px', gap: '10px', text: '13px' },
  roomy: { rowY: '15px', controlH: '44px', buttonH: '36px', gap: '16px', text: '14px' },
} as const

/**
 * A page carrying one static staff table. A static table pads every cell with
 * `--sv-density-row-y`, so the padding of its first cell IS the step the page
 * runs at, read off the paint rather than off an attribute.
 */
const staffDirectoryPage = (
  id: string,
  path: string,
  heading: string,
  access?: 'authenticated'
) => ({
  id,
  name: `directory-${id}`,
  path,
  ...(access && { access }),
  components: [
    { type: 'text' as const, element: 'h1' as const, content: heading },
    {
      type: 'table' as const,
      tableHeaders: ['Name', 'Team'],
      tableRows: [
        ['Camille Durand', 'Finance'],
        ['Yanis Belkacem', 'IT support'],
      ],
    },
  ],
})

// ── One badge form, app-wide (APP-DESIGN-030..032) ──────────────────────
//
// The template canvases draw every outcome badge — a deal won, a request
// approved, a ticket resolved — as an OUTLINE with a leading DOT in the option
// colour, on a transparent chip. The grid's status pill, a list item's badge
// and a kanban footer badge are each drawn by their own island recipe, which
// `design.components.badge` does not reach. `design.badgeForm` names the form
// once for every surface that draws an option as a badge.

const badgeFormApp = (badgeForm?: 'filled' | 'outline-dot') =>
  ({
    name: 'design-badge-form',
    ...(badgeForm === undefined ? {} : { design: { badgeForm } }),
    tables: [
      {
        id: 1,
        name: 'requests',
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' },
          {
            id: 2,
            name: 'decision',
            type: 'status',
            options: [
              { value: 'Approved', color: '#16A34A' },
              { value: 'Rejected', color: '#DC2626' },
              { value: 'Pending' },
            ],
          },
        ],
      },
    ],
    pages: [
      {
        name: 'requests',
        path: '/requests',
        meta: { lang: 'en-US', title: 'Requests', description: 'Every request and its decision' },
        components: [
          {
            type: 'table',
            props: { 'data-testid': 'requests-grid' },
            dataSource: { table: 'requests' },
            columns: [
              { field: 'title', label: 'Request' },
              { field: 'decision', label: 'Decision' },
            ],
          },
          {
            type: 'list',
            props: { id: 'request-list' },
            dataSource: { table: 'requests' },
            listDisplay: { itemTemplate: { title: '$record.title', badge: '$record.decision' } },
          },
          {
            type: 'kanban',
            props: { 'data-testid': 'request-board' },
            dataSource: { table: 'requests' },
            kanbanGroupBy: { field: 'decision' },
            card: {
              children: [{ type: 'text', element: 'h3', content: '$record.title' }],
              footer: [{ field: 'decision', format: 'badge' }],
            },
          },
        ],
      },
    ],
  }) as never

const REQUEST_ROWS = [
  "INSERT INTO requests (title, decision) VALUES ('Remote work 29 Sep – 13 Oct', 'Approved'), ('Conference trip', 'Rejected'), ('Parental leave', 'Pending')",
]

/** The three badges a reader sees for one request, one per surface. */
const badgesOf = (page: Page, title: string): readonly Locator[] => [
  page
    .getByTestId('requests-grid')
    .getByRole('row')
    .filter({ hasText: title })
    .locator('td[data-field="decision"] span')
    .first(),
  page
    .locator('#request-list [data-list-item]')
    .filter({ hasText: title })
    .locator('[data-list-badge]'),
  page
    .getByTestId('request-board')
    .locator('[data-card]')
    .filter({ hasText: title })
    .locator('[data-footer-format="badge"]'),
]

const openRequests = async (page: Page) => {
  await page.goto('/requests')
  await waitForIslandReady(page, '#request-list')
  await expect(page.getByTestId('request-board').locator('[data-card]')).toHaveCount(3)
}

/** A chip's fill, its edge width, and the colour of its dot (null: no dot). */
const badgeShape = (chip: Locator) =>
  chip.evaluate((element) => {
    const style = getComputedStyle(element)
    const dot = element.querySelector('[data-badge-dot]')
    return {
      fill: style.backgroundColor,
      edge: style.borderTopWidth,
      dot: dot === null ? null : getComputedStyle(dot).backgroundColor,
    }
  })

// ── A ladder that sizes the controls (APP-DESIGN-036..041) ──────────────
//
// A scale for large controls: ordinary controls 48px high, small ones and menu
// items at least 44px, body text 17px and secondary text 15px. Every number
// below is off the engine's own control sizes ON PURPOSE (a default button is
// 32px with a 14px label, shadcn/ui's `text-sm` since DEC-1689 point 9; a
// select trigger 32px, a menu item 26px, a confirmation's buttons 28px with a
// 12.8px label), so a reading of one of them can only have come from this
// ladder reaching the control.

/** The ladder an app opting into scaled controls declares, cozy being the step its pages run at. */
const SCALED_DENSITY_STEPS = {
  compact: { rowY: '5px', controlH: '40px', buttonH: '36px', gap: '7px', text: '11px' },
  cozy: { rowY: '12px', controlH: '48px', buttonH: '44px', gap: '8px', text: '15px' },
  roomy: { rowY: '16px', controlH: '56px', buttonH: '48px', gap: '16px', text: '17px' },
} as const

/** The scaled ladder with its compact small-button height replaced. */
const withCompactButtonH = (buttonH: string) => ({
  ...SCALED_DENSITY_STEPS,
  compact: { ...SCALED_DENSITY_STEPS.compact, buttonH },
})

/** Body text 17px on 26px, secondary text 15px on 22px. */
const SCALED_TYPE_STEPS = {
  body: { size: '17px', lineHeight: 1.53 },
  bodySmall: { size: '15px', lineHeight: 1.47 },
} as const

/**
 * One of each control family the scale reaches, on a page of an invoicing
 * back office: a sidebar, a plain button, a button that asks before it acts,
 * a text field, a select, a tab set and a menu.
 *
 * The confirmation's action is a request the spec never sends: only the
 * dialog's own buttons are measured, and it is closed unconfirmed.
 */
const CONTROL_SAMPLER = [
  {
    type: 'sidebar' as const,
    groups: [
      {
        label: 'Workspace',
        items: [
          { label: 'Invoices', href: '/' },
          { label: 'Customers', href: '/customers' },
        ],
      },
    ],
  },
  { type: 'button' as const, content: 'Save changes' },
  {
    type: 'button' as const,
    content: 'Archive the quarter',
    confirm: {
      title: 'Archive the quarter?',
      message: 'Every invoice of the quarter moves to the archive.',
      confirmLabel: 'Archive',
      cancelLabel: 'Keep them',
    },
    action: {
      type: 'fetch' as const,
      url: '/api/mock/quarters/q3/archive',
      method: 'POST' as const,
    },
  },
  { type: 'input' as const, props: { 'aria-label': 'Customer name' } },
  {
    type: 'select' as const,
    props: { id: 'plan-select', label: 'Plan' },
    options: [
      { label: 'Starter', value: 'starter' },
      { label: 'Pro', value: 'pro' },
    ],
    defaultValue: 'starter',
  },
  {
    type: 'tabs' as const,
    defaultTab: 'invoicing',
    panels: [
      { id: 'invoicing', label: 'Invoicing', body: 'Send an invoice, chase it, reconcile it.' },
      { id: 'recruiting', label: 'Recruiting', body: 'Post a role, screen, hire.' },
    ],
  },
  {
    type: 'dropdown-menu' as const,
    triggerLabel: 'More actions',
    menuItems: [
      { label: 'Duplicate', action: { type: 'navigate' as const, path: '/' } },
      { label: 'Export', action: { type: 'navigate' as const, path: '/' } },
    ],
  },
]

/** An app drawing the sampler on its home page, under the given `design`. */
const controlSamplerApp = (name: string, design: Record<string, unknown>) =>
  ({
    name,
    design,
    pages: [{ id: '1', name: 'invoices', path: '/', components: CONTROL_SAMPLER }],
  }) as const

/** A control's rendered height, rounded to the pixel, and its computed font size. */
const sizeOf = async (control: Locator): Promise<{ height: number; fontSize: string }> => {
  await expect(control).toBeVisible()
  const box = await control.boundingBox()
  const fontSize = await control.evaluate((element) => getComputedStyle(element).fontSize)
  return { height: Math.round(box?.height ?? 0), fontSize }
}

/** The four controls every sampler page draws without being opened. */
const samplerControls = (page: Page) => ({
  button: page.getByRole('button', { name: 'Save changes' }),
  field: page.getByRole('textbox', { name: 'Customer name' }),
  select: page.locator('[data-slot="select-trigger"]'),
  sidebarEntry: page.getByRole('link', { name: 'Invoices' }),
})

/**
 * Open the sampler's menu, retrying the click until the island has hydrated,
 * and wait for its opening zoom to finish: an item measured mid-animation is
 * drawn at 95% of its height.
 */
const openSamplerMenu = async (page: Page): Promise<Locator> => {
  const item = page.getByRole('menuitem', { name: 'Duplicate' })
  await expect(async () => {
    await page.getByRole('button', { name: 'More actions' }).click()
    await expect(item).toBeVisible({ timeout: 1000 })
  }).toPass()
  await page
    .getByRole('menu')
    .evaluate((menu) => Promise.all(menu.getAnimations({ subtree: true }).map((a) => a.finished)))
  return item
}

/** Open the sampler's confirmation and return the dialog, unconfirmed. */
const openSamplerConfirmation = async (page: Page): Promise<Locator> => {
  const dialog = page.getByRole('alertdialog', { name: 'Archive the quarter?' })
  await expect(async () => {
    await page.getByRole('button', { name: 'Archive the quarter' }).click()
    await expect(dialog).toBeVisible({ timeout: 1000 })
  }).toPass()
  return dialog
}

/** The customers a portal's list pages through, two at a time (APP-DESIGN-042). */
const CLIENT_PORTAL_TABLES = [
  {
    id: 1,
    name: 'customers',
    fields: [
      { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
      { id: 2, name: 'email', type: 'email' as const },
    ],
    permissions: { create: 'all' as const, read: 'all' as const },
  },
]

/** A two-step onboarding form writing a customer (APP-DESIGN-042). */
const CLIENT_PORTAL_FORMS = [
  {
    id: 1,
    name: 'onboarding',
    title: 'Join the workspace',
    submitTo: { table: 'customers' },
    layout: 'multi-step' as const,
    fields: [
      { kind: 'table-field' as const, column: 'name', required: true },
      { kind: 'table-field' as const, column: 'email' },
    ],
    steps: [
      { id: 'who', fields: ['name'] },
      { id: 'contact', fields: ['email'] },
    ],
    onSuccess: { type: 'toast' as const, message: 'Welcome aboard' },
  },
]

/** Three customers, so the list draws its Load more under the first two. */
const SEED_CUSTOMERS =
  "INSERT INTO customers (name, email) VALUES ('Northwind Traders', 'ap@northwind.example'), ('Alder & Finch', 'billing@alderfinch.example'), ('Maison Arden', 'compta@arden.example')"

/**
 * A portal page drawing a callback form posting to an endpoint, the two-step
 * onboarding form, a sign-in form, a dialog asking for a confirmation and the
 * customer list: every button its components draw for themselves.
 */
const clientPortalPage = (id: string, path: string) => ({
  id,
  name: 'portal',
  path,
  meta: { lang: 'en-US', title: 'Client portal', description: 'Requests and accounts' },
  components: [
    {
      type: 'form' as const,
      props: { id: 'callback-form' },
      endpoint: {
        url: '/api/mock/callbacks',
        method: 'POST' as const,
        submitLabel: 'Request a callback',
      },
      fields: [{ field: 'phone', control: 'text' as const, label: 'Phone number' }],
    },
    { type: 'form' as const, props: { id: 'onboarding-form' }, formRef: 'onboarding' },
    {
      type: 'form' as const,
      props: { id: 'sign-in-form' },
      action: { type: 'auth' as const, method: 'login' as const, strategy: 'email' as const },
    },
    {
      type: 'button' as const,
      props: {
        id: 'open-terms',
        label: 'Read the terms',
        interactions: { click: { modal: 'terms-dialog' } },
      },
    },
    {
      type: 'dialog' as const,
      props: { id: 'terms-dialog', title: 'Terms of service', confirmLabel: 'I agree' },
      content: 'Invoices are payable within thirty days.',
    },
    {
      type: 'list' as const,
      props: { id: 'customer-list' },
      dataSource: { table: 'customers', limit: 2 },
      listDisplay: { itemTemplate: { title: '$record.name' }, loadMore: 'button' as const },
    },
  ],
})

/** A client portal whose one page is the portal page (APP-DESIGN-042). */
const clientPortalApp = (name: string, controls: 'fixed' | 'scaled') =>
  ({
    name,
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    design: {
      typeScale: { steps: SCALED_TYPE_STEPS },
      density: { controls, default: 'cozy' as const, steps: SCALED_DENSITY_STEPS },
    },
    tables: CLIENT_PORTAL_TABLES,
    forms: CLIENT_PORTAL_FORMS,
    pages: [clientPortalPage('1', '/')],
  }) as const

/** Every button the portal page's components draw for themselves, opened where needed. */
const measurePortalButtons = async (page: Page, path: string) => {
  await page.goto(path)
  await waitForIslandReady(page, '#customer-list')
  const sizes = {
    submit: await sizeOf(page.getByRole('button', { name: 'Request a callback' })),
    next: await sizeOf(page.locator('#onboarding-form').getByRole('button', { name: 'Next' })),
    signIn: await sizeOf(page.locator('#sign-in-form button[type="submit"]')),
    loadMore: await sizeOf(page.getByRole('button', { name: /load more/i })),
  }
  // A dialog that asks for a confirmation is an alert dialog: its Cancel
  // and its confirm are drawn at the default size, so they take
  // `controlH` like any other default button (the size drawn decides)
  const dialog = page.getByRole('alertdialog', { name: 'Terms of service' })
  await expect(async () => {
    if (!(await dialog.isVisible())) {
      await page.getByRole('button', { name: 'Read the terms' }).click()
    }
    await expect(dialog).toBeVisible({ timeout: 1000 })
  }).toPass()
  // Measured at rest: mid-zoom, a button is drawn at 95% of its height
  await dialog.evaluate((element) =>
    Promise.all(element.getAnimations({ subtree: true }).map((a) => a.finished))
  )
  const confirm = await sizeOf(dialog.getByRole('button', { name: 'I agree' }))
  const cancel = await sizeOf(dialog.getByRole('button', { name: 'Cancel' }))
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toBeHidden()
  return { ...sizes, confirm, cancel }
}

/** The portal's buttons at their built-in sizes: 32px with a 14px label, Load more 28px at 12.8px. */
const BUILT_IN_PORTAL_BUTTONS = {
  submit: { height: 32, fontSize: '14px' },
  next: { height: 32, fontSize: '14px' },
  signIn: { height: 32, fontSize: '14px' },
  loadMore: { height: 28, fontSize: '12.8px' },
  confirm: { height: 32, fontSize: '14px' },
  cancel: { height: 32, fontSize: '14px' },
}

/** The portal's buttons at cozy: 48px with 17px labels, the small Load more 44px at 15px. */
const SCALED_PORTAL_BUTTONS = {
  submit: { height: 48, fontSize: '17px' },
  next: { height: 48, fontSize: '17px' },
  signIn: { height: 48, fontSize: '17px' },
  loadMore: { height: 44, fontSize: '15px' },
  confirm: { height: 48, fontSize: '17px' },
  cancel: { height: 48, fontSize: '17px' },
}

/** A text field and a due-date field, side by side on an invoice (APP-DESIGN-044). */
const INVOICE_DATE_FIELDS = [
  { type: 'input' as const, props: { 'aria-label': 'Customer name' } },
  {
    type: 'date-picker' as const,
    props: { id: 'due-date', label: 'Due date', placeholder: 'Pick a due date' },
    dateFormat: 'YYYY-MM-DD',
  },
]

/** An invoice page drawing a text field and a due-date field (APP-DESIGN-044). */
const invoiceDateApp = (name: string, controls: 'fixed' | 'scaled') =>
  ({
    name,
    design: {
      typeScale: { steps: SCALED_TYPE_STEPS },
      density: { controls, default: 'cozy' as const, steps: SCALED_DENSITY_STEPS },
    },
    pages: [{ id: '1', name: 'invoice', path: '/', components: INVOICE_DATE_FIELDS }],
  }) as const

/** The text field and the due-date field of an invoice page, measured. */
const measureInvoiceDateFields = async (page: Page) => ({
  field: await sizeOf(page.getByRole('textbox', { name: 'Customer name' })),
  dueDate: await sizeOf(page.getByRole('button', { name: /Due date|Pick a due date/ })),
})

/**
 * A dispatch board's page (APP-DESIGN-045): two popovers opened by a declared
 * button, one at the default size and one small, a reorderable run sheet and
 * the customer grid gathering its options into a toolbar View menu. Each draws
 * a button recipe under its own anatomy slot rather than `data-slot="button"`.
 */
const DISPATCH_BOARD = [
  {
    type: 'popover' as const,
    props: { id: 'filters-popover' },
    children: [
      { type: 'button' as const, props: { id: 'open-filters', label: 'Filters' } },
      { type: 'text' as const, element: 'p' as const, content: 'Only rounds due today' },
    ],
  },
  {
    type: 'popover' as const,
    props: { id: 'columns-popover' },
    children: [
      {
        type: 'button' as const,
        size: 'sm' as const,
        props: { id: 'open-columns', label: 'Columns' },
      },
      { type: 'text' as const, element: 'p' as const, content: 'Driver, van, first stop' },
    ],
  },
  {
    type: 'reorderable-list' as const,
    props: { id: 'run-sheet' },
    reorderable: true,
    children: [
      {
        type: 'item' as const,
        props: { id: 'stop-1' },
        content: 'Depot, Rue des Tanneurs Rêveurs',
      },
      { type: 'item' as const, props: { id: 'stop-2' }, content: 'Northwind Traders, Quai Est' },
    ],
  },
  {
    type: 'table' as const,
    dataSource: { table: 'customers' },
    // The email starts hidden: a one-page grid keeps its View menu only
    // while a field waits behind it
    columns: [
      { field: 'name', label: 'Customer' },
      { field: 'email', label: 'Email', visible: 'hidden' as const },
    ],
    viewOptions: 'toolbar' as const,
  },
]

/** A dispatch board whose one page draws the board (APP-DESIGN-045). */
const dispatchBoardApp = (name: string, controls: 'fixed' | 'scaled') =>
  ({
    name,
    design: {
      typeScale: { steps: SCALED_TYPE_STEPS },
      density: { controls, default: 'cozy' as const, steps: SCALED_DENSITY_STEPS },
    },
    tables: CLIENT_PORTAL_TABLES,
    pages: [{ id: '1', name: 'dispatch', path: '/', components: DISPATCH_BOARD }],
  }) as const

/** Every control the dispatch board draws under its own slot, measured at rest. */
const measureDispatchBoard = async (page: Page, path = '/') => {
  await page.goto(path)
  const grip = page.locator('#run-sheet [data-slot="reorderable-list-handle"]').first()
  await expect(grip).toBeVisible()
  const gripBox = await grip.boundingBox()
  // Measured once mounted: the server draws a placeholder of the trigger first
  for (const trigger of ['#open-filters', '#open-columns']) {
    await expect(page.locator(trigger)).toHaveAttribute('data-slot', 'popover-trigger')
  }
  return {
    filters: await sizeOf(page.locator('#open-filters')),
    columns: await sizeOf(page.locator('#open-columns')),
    view: await sizeOf(page.getByRole('button', { name: 'View', exact: true })),
    grip: { height: Math.round(gripBox?.height ?? 0), width: Math.round(gripBox?.width ?? 0) },
  }
}

/** A Pause button whose request fails, raising a failure toast with Retry (APP-DESIGN-046). */
const STOCK_ROOM = [
  {
    type: 'button' as const,
    content: 'Pause the nightly sync',
    action: {
      type: 'fetch' as const,
      url: '/api/mock/syncs/nightly/pause',
      method: 'POST' as const,
      onError: {
        type: 'toast' as const,
        variant: 'destructive' as const,
        message: 'Could not pause the nightly sync',
        actionLabel: 'Retry',
      },
    },
  },
]

/**
 * A stock room's page (APP-DESIGN-046): a Pause button whose request fails, so
 * the failure toast stays, offering Retry and a control to dismiss it.
 */
const stockRoomApp = (name: string, controls: 'fixed' | 'scaled') =>
  ({
    name,
    design: {
      typeScale: { steps: SCALED_TYPE_STEPS },
      density: { controls, default: 'cozy' as const, steps: SCALED_DENSITY_STEPS },
    },
    pages: [{ id: '1', name: 'stock-room', path: '/', components: STOCK_ROOM }],
  }) as const

/** Press Pause against a failing endpoint and measure the failure toast's two buttons. */
const measureFailureToastButtons = async (page: Page, path = '/') => {
  await page.route('**/api/mock/syncs/nightly/pause', (route) =>
    route.fulfill({ status: 500, contentType: 'application/json', body: '{}' })
  )
  await page.goto(path)
  const toast = page
    .locator('[data-toast]')
    .filter({ hasText: 'Could not pause the nightly sync' })
    .first()
  await expect(async () => {
    await page.getByRole('button', { name: 'Pause the nightly sync' }).click()
    await expect(toast).toBeVisible({ timeout: 1000 })
  }).toPass()
  const retry = await toast.getByRole('button', { name: 'Retry' }).boundingBox()
  const dismiss = await toast.locator('[data-toast-dismiss]').boundingBox()
  return {
    retryHeight: Math.round(retry?.height ?? 0),
    dismissHeight: Math.round(dismiss?.height ?? 0),
    dismissWidth: Math.round(dismiss?.width ?? 0),
  }
}

test.describe('US-DESIGN-DESIGN-KEY: the unified `design` key', () => {
  test(
    'APP-DESIGN-001: should REFUSE the removed top-level `theme`, naming where every member went',
    { tag: ['@spec', '@domain:design'] },
    async () => {
      // GIVEN: A config on the position DEC-128 removed. Written inline rather than
      // through a helper: this fixture IS the old shape, and a migration sweep over
      // the file must not helpfully migrate the very input the assertion exists to
      // refuse.
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'removed-theme-app',
          theme: { colors: { signature: '#6b7f5e' }, borderRadius: { md: '0.5rem' } },
        }),
        'json'
      )

      try {
        // WHEN: The config is validated
        const result = await captureCliCommand('validate', [configPath])

        // THEN: It is refused — and the message names the DESTINATION for every
        // member, not merely the offending key. A rename is not a typo: an
        // author reading a list of twenty accepted keys to discover that
        // `borderRadius` is now `radius` is doing the work this message exists
        // to do for them.
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('Validation failed')
        expect(result.stderr).toContain('`theme` has been removed')
        expect(result.stderr).toContain('`design.colors`')
        expect(result.stderr).toContain('`design.radius`')
        expect(result.stderr).toContain('`design.elevation`')
        expect(result.stderr).toContain('`design.typeScale.families`')

        // AND: the generic near-miss help is REPLACED, not joined. Both lines
        // are the right answer to a slip of the fingers and the wrong answer to
        // a config written correctly against last month's schema.
        expect(result.stderr).not.toContain('Did you mean')
        expect(result.stderr).not.toContain('Accepted here')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'APP-DESIGN-002: should REFUSE the removed `design.theme` block at its nested position too',
    { tag: ['@spec', '@domain:design'] },
    async () => {
      // GIVEN: The tokens declared under `design.theme`, a position the config does
      // not accept.
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'removed-design-theme-app',
          design: { theme: { colors: { signature: '#6b7f5e' } } },
        }),
        'json'
      )

      try {
        // WHEN: The author validates it
        const result = await captureCliCommand('validate', [configPath])

        // THEN: It is refused, and the message names the nested spelling the
        // author actually wrote rather than the root one, so a config carrying
        // both is not left guessing which of the two the CLI is complaining at
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('`design.theme` has been removed')
        expect(result.stderr).toContain('`design.colors`')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'APP-DESIGN-003: should REFUSE `design.scales`, naming the split and what has no replacement',
    { tag: ['@spec', '@domain:design'] },
    async () => {
      // GIVEN: A config on the removed ladder key. Three of its seven ladders
      // moved and four have no replacement, so a message that only named a
      // destination would be a half-truth for the other four.
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'removed-scales-app',
          design: { scales: { spacing: { '4': '1rem' }, fontSizes: { base: '0.875rem' } } },
        }),
        'json'
      )

      try {
        // WHEN: The author validates it
        const result = await captureCliCommand('validate', [configPath])

        // THEN: It is refused, and the message is honest in both directions —
        // it names where the three ladders that moved now live, and says in as
        // many words that the other four have no replacement
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('`design.scales` has been removed and split')
        expect(result.stderr).toContain('`design.spacing`')
        expect(result.stderr).toContain('`design.motion.durations`')
        expect(result.stderr).toContain('have no replacement')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'APP-DESIGN-004: should refuse a `design.colorRoles` entry documenting an undeclared colour',
    { tag: ['@spec', '@domain:design'] },
    async () => {
      // GIVEN: Guidance written against a token name that is one hyphen away
      // from the declared one — `signature-foreground` where the palette says
      // `signature-fg`. This is the mistake a reader's eye skips, and without
      // the check the guidance would render nowhere with nothing said.
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'unknown-colour-role-app',
          design: {
            colors: { signature: '#6b7f5e', 'signature-fg': '#4a5c3f' },
            colorRoles: {
              'signature-foreground': { usage: 'Accent text on a light surface.' },
            },
          },
        }),
        'json'
      )

      try {
        // WHEN: The config is validated
        const result = await captureCliCommand('validate', [configPath])

        // THEN: It is refused, the offending key is quoted back, and the
        // declared tokens are listed so the fix does not require a second run
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain("colour 'signature-foreground'")
        expect(result.stderr).toContain('signature-fg')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'APP-DESIGN-005: should refuse a `design.components` key that is not an engine component type',
    { tag: ['@spec', '@domain:design'] },
    async () => {
      // GIVEN: A config carrying the OLD spelling — guidance keyed by a template
      // name under `design.components`. That key belongs to the operator's
      // per-engine-type style block, so `section-heading` names nothing the engine
      // renders.
      //
      // For the author this is guidance that renders nowhere, and the schema itself
      // catches it rather than a second pass.
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'stale-component-guidance-app',
          components: [
            {
              name: 'section-header',
              type: 'container',
              guidance: { usage: 'A titled band introducing a page section.' },
              children: [{ type: 'text', element: 'h2', content: '$title' }],
            },
          ],
          design: {
            components: {
              'section-heading': { usage: 'A titled band introducing a page section.' },
            },
          },
        }),
        'json'
      )

      try {
        // WHEN: The config is validated
        const result = await captureCliCommand('validate', [configPath])

        // THEN: It is refused, naming the key that does not resolve. A closed
        // Struct is what makes this reportable at all: an Effect v4
        // `Schema.Record` would have DELETED the entry with no error and
        // printed `Valid configuration` over styles that were gone.
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('section-heading')
        expect(result.stdout).not.toContain('Valid configuration')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'APP-DESIGN-006: should name a MALFORMED guidance key rather than silently dropping it',
    { tag: ['@spec', '@domain:design'] },
    async () => {
      // GIVEN: A colour role keyed `Signature` instead of `signature`.
      //
      // This is the spec that justifies the open record key. Effect v4's
      // `Schema.Record` DELETES an entry whose key fails the key schema — with
      // no error, under every option — so a `ColorNameSchema`-keyed record
      // would swallow this entry and `validate` would print `Valid
      // configuration` over guidance that no longer exists.
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'shouty-colour-role-app',
          design: {
            colors: { signature: '#6b7f5e' },
            colorRoles: { Signature: { usage: 'Accent fill.' } },
          },
        }),
        'json'
      )

      try {
        // WHEN: The config is validated
        const result = await captureCliCommand('validate', [configPath])

        // THEN: The malformed key survives to be named — the failure mode this
        // design exists to prevent is a SILENT success, so the exit code
        // matters as much as the message
        expect(result.exitCode).toBe(1)
        // The key is named, under the record that declares it
        expect(result.stderr).toContain("'Signature'")
        expect(result.stderr).toContain('design.colorRoles')
        expect(result.stdout).not.toContain('Valid configuration')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'APP-DESIGN-007: should boot an app whose design carries voice, principles and usage rules',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A complete design system — the voice, principles and usage keys,
      // declared alongside the tokens and pointed at real colours and a real
      // component template.
      await startServerWithSchema({
        name: 'full-design-system-app',
        components: [
          {
            name: 'section-header',
            type: 'container',
            guidance: { usage: 'A titled band.' },
            children: [{ type: 'text', element: 'h2', content: '$title' }],
          },
        ],
        design: {
          colors: ACCENT_PALETTE,
          principles: ['Restraint over ornament', 'Colour is spent on error, and nowhere else'],
          voice: {
            personality: ['warm', 'direct', 'never condescending'],
            pronoun: 'tu',
            prefer: ['Lead a CTA with its verb.'],
            avoid: ['No exclamation marks in product chrome.'],
            tone: {
              empty: 'Say what this is, then the one next action.',
              error: 'State the constraint, then offer two ways forward. Never accuse.',
              destructive: 'Name what is deleted, how many, and whether it is reversible.',
            },
          },
          colorRoles: {
            signature: { usage: 'One accent per viewport.', pairsWith: 'signature-fg' },
          },
        },
        pages: [ACCENT_PAGE],
      })

      // WHEN: The app is loaded
      await page.goto('/')

      // THEN: It serves normally — the voice layer is declarative metadata and
      // must never affect rendering or block a boot
      await expect(page.getByText('Accent eyebrow')).toBeVisible()

      // AND: The tokens declared beside it still reach the stylesheet, so the
      // new keys did not displace the old one
      const css = await (await page.request.get('/assets/output.css')).text()
      expect(css).toContain(SIGNATURE_DECLARATION)
    }
  )

  test(
    'APP-DESIGN-008: should not emit a CSS variable for the declared-but-discarded face `lineHeight`',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A theme declaring `fonts.body.lineHeight`, which validates.
      //
      // THIS SPEC PINS A KNOWN DIVERGENCE, NOT A DESIRED BEHAVIOUR (DEC-086).
      // `generateThemeFonts` emits `--font-{cat}`, `-style`, `-transform` and
      // `-letter-spacing`, and reads `lineHeight` nowhere; nothing else in
      // `src/` reads it either. A design system that documents a value the
      // renderer discards is worse than no design system, so the divergence is
      // recorded here in executable form.
      //
      // If `lineHeight` is wired through, or removed from the schema, this spec
      // fails, and the documentation owes an update with it.
      await startServerWithSchema({
        name: 'inert-font-fields-app',
        design: {
          colors: ACCENT_PALETTE,
          typeScale: { families: { body: { family: 'Inter', lineHeight: '1.9' } } },
        },
        pages: [ACCENT_PAGE],
      })

      // WHEN: The compiled stylesheet is fetched
      const css = await (await page.request.get('/assets/output.css')).text()

      // THEN: The font family DID reach CSS — the positive control, without
      // which the absence below would prove nothing (a stylesheet that failed
      // to compile at all would satisfy a bare `not.toContain`)
      expect(css).toContain('--font-body:')
      expect(css).toContain('Inter')

      // AND: The declared line height reached nothing
      expect(css).not.toContain('1.9')
      expect(css).not.toContain('--font-body-line-height')
    }
  )

  // ==========================================================================
  // THE CHARTER SURFACES (DEC-091) `design.typeScale`, `design.logo` and
  // `design.imagery` — the three sections a public brand charter has.
  //
  // `typeScale` carries a second burden the other two do not: `steps` is the
  // SUPERSESSION of three inert fields on the FACE, and that claim is only true
  // if the ladder reaches CSS where they never did. APP-DESIGN-009 is the spec
  // that makes the claim falsifiable.
  // ==========================================================================

  test(
    'APP-DESIGN-009: should emit a working `text-{step}` utility for every declared type-scale step',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: An app declaring BOTH spellings of the same intent — the type
      // ladder, and the inert face `size` / `lineHeight` it replaces.
      // Declaring both in one config is what makes this a comparison rather
      // than two separate assertions: the same stylesheet either honours one
      // and not the other, or the supersession claim is false.
      //
      // The values are chosen to be unmistakable in a grep. `4.25rem` and `1.15`
      // appear nowhere in the v1 token layer, and — the trap that matters — neither
      // is a SUBSTRING of anything the platform emits. `99px`, for one, matches
      // inside the platform's `9999px` radius token, and a `toContain` would pass
      // for entirely the wrong reason.
      await startServerWithSchema({
        name: 'type-scale-app',
        design: {
          colors: ACCENT_PALETTE,
          typeScale: {
            families: { title: { family: 'Inter', size: '7.75rem', lineHeight: '1.85' } },
            steps: {
              h1: { size: '4.25rem', lineHeight: 1.15, weight: 700, letterSpacing: '-0.02em' },
            },
          },
        },
        // A page that USES the step, not merely one that renders. This is load-bearing
        // rather than incidental: `@theme static` guarantees the `--text-*` VARIABLES
        // reach `:root` unconditionally, but the `text-h1` UTILITY is only generated
        // when the build-time candidate scan sees the class name somewhere. What an
        // author does is declare the step and then use it, so that is what this
        // exercises.
        pages: [
          {
            ...ACCENT_PAGE,
            components: [
              {
                type: 'text' as const,
                element: 'h1' as const,
                props: { className: 'text-h1' },
                content: 'Charter',
              },
            ],
          },
        ],
      })

      // WHEN: The compiled stylesheet is fetched
      const css = await (await page.request.get('/assets/output.css')).text()

      // THEN: The step is a real Tailwind token — the bare `--text-h1` plus the
      // three modifiers Tailwind folds into the utility.
      expect(css).toContain('--text-h1: 4.25rem;')
      expect(css).toContain('--text-h1--line-height: 1.15;')
      expect(css).toContain('--text-h1--font-weight: 700;')
      expect(css).toContain('--text-h1--letter-spacing: -0.02em;')

      // AND: A `text-h1` utility exists and carries all four properties. This
      // is the assertion that separates "a variable was emitted" from "an
      // author can use it" — a `--text-h1` nobody can reach would be a fourth
      // inert field, not a replacement for three.
      expect(css).toMatch(/\.text-h1\s*\{[^}]*font-size:\s*var\(--text-h1\)/s)
      expect(css).toMatch(/\.text-h1\s*\{[^}]*--text-h1--line-height/s)
      expect(css).toMatch(/\.text-h1\s*\{[^}]*--text-h1--font-weight/s)

      // AND: The fields it supersedes STILL reach nothing — the other half of
      // the comparison, and the reason DEC-091 supersedes rather than wires
      // them. Without these two lines the four assertions above would prove
      // that the scale works and nothing at all about why it was needed.
      expect(css).not.toContain('7.75rem')
      expect(css).not.toContain('1.85')

      // AND: The positive control on that absence — the font family DID reach
      // CSS from the very same `fonts.title` block, so the stylesheet is real
      // and the two absences above are the renderer discarding those fields,
      // not a compile that produced nothing.
      expect(css).toContain('--font-title:')
      expect(css).toContain('Inter')
    }
  )

  test(
    'APP-DESIGN-010: should publish the type scale as a ladder, largest-first, whatever order it was written in',
    { tag: ['@spec', '@domain:design'] },
    async () => {
      // GIVEN: A scale written in deliberately scrambled order. An author
      // adding `display` last, after the body sizes are settled, is the normal
      // case rather than a contrived one.
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'ladder-order-app',
          design: {
            typeScale: {
              steps: {
                caption: { size: '0.8125rem' },
                h1: { size: '4.25rem' },
                display: { size: '6.5rem' },
                body: { size: '1.0625rem' },
              },
            },
          },
        }),
        'json'
      )

      try {
        // WHEN: The design system is exported for a reader
        const result = await captureCliCommand('design-system', [configPath])
        expect(result.exitCode).toBe(0)

        // THEN: The four steps read largest-first. A type scale out of order is not a
        // scale — it is a list of sizes with the relationship between them removed,
        // which is the one thing a ladder exists to show. Read the first cell of every
        // markdown row and keep the four steps this config declares. Deliberately NOT
        // a `RegExp.test(...)` call: `scripts/progress/check-progress.ts` scans spec
        // files for `test(` and would read one inside a test BODY as a second,
        // untagged test declaration.
        const LADDER_STEPS = new Set(['display', 'h1', 'body', 'caption'])
        const rows = result.stdout
          .split('\n')
          .map((line) => line.split('|')[1]?.trim() ?? '')
          .filter((step) => LADDER_STEPS.has(step))
        expect(rows).toEqual(['display', 'h1', 'body', 'caption'])

        // ─── WHY THIS ASSERTS THE EXPORT AND NOT THE STYLESHEET ─────────────
        //
        // The order of the `--text-*` declarations in `/assets/output.css` proves
        // nothing: the CSS pipeline reorders `--text-*` tokens downstream of Sovrium,
        // so the SERVED stylesheet is largest-first whatever the generator emits.
        //
        // So declaration order in the stylesheet is not Sovrium's to guarantee. The
        // export IS ours end to end — and it is also where the ordering matters,
        // because it is the artifact a human or an agent reads the ladder FROM. The
        // generator's own ordering keeps its unit coverage in `generateThemeTypeScale`
        // — "emits steps largest-first" — which is sound because it reads the
        // generator's output directly rather than through the schema decoder.
        //
        // ─── WHAT THIS SPEC DOES AND DOES NOT GUARD ───────────────
        //
        // Narrower than it looks, and worth stating so a future reader does not
        // over-trust it. A decoded `Schema.Struct` reconstructs its object in
        // FIELD-DECLARATION order, not input order — so by the time any consumer sees
        // `typeScale`, the ladder order is already guaranteed by the schema itself,
        // independently of every `TYPE_SCALE_STEPS` loop. Rewiring those loops to
        // `Object.keys` changes nothing observable, and this spec passes when they
        // are.
        //
        // What it DOES catch is a tidy-up that sorts the table (`body, caption,
        // display, h1`) or a reordering of the Struct's fields.
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'APP-DESIGN-011: should refuse a mistyped type-scale step and name it, never silently drop it',
    { tag: ['@spec', '@domain:design'] },
    async () => {
      // GIVEN: A ladder with a step name that does not exist, declared where
      // steps go. `h7` is the shape of the mistake: plausible, adjacent to six
      // real names, and invisible on a reread. `h1` beside it is real, so the
      // config's only defect is the one under test.
      //
      // THIS IS THE SPEC THAT GUARDS A SCHEMA-SHAPE DECISION. Effect v4's
      // `Schema.Record` silently DROPS an entry whose key fails the key schema
      // — no error under any option, including `errors: 'all'`. Had the type
      // scale been a Record, this config would report `Valid configuration`,
      // ship, and render no `h7` anywhere, with nothing naming the key that
      // vanished. It is a Struct precisely so the failure below is expressible.
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'mistyped-step-app',
          design: { typeScale: { steps: { h1: { size: '4.25rem' }, h7: { size: '0.75rem' } } } },
        }),
        'json'
      )

      try {
        // WHEN: The config is validated
        const result = await captureCliCommand('validate', [configPath])

        // THEN: It is refused, and the offending key is quoted back
        expect(result.exitCode).not.toBe(0)
        expect(result.stderr + result.stdout).toContain('h7')

        // AND: It never reports success — the failure mode this guards is a
        // config that passes while quietly discarding what the author wrote.
        expect(result.stdout).not.toContain('Valid configuration')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'APP-DESIGN-012: should refuse a type-scale step naming a font face the theme never declared',
    { tag: ['@spec', '@domain:design'] },
    async () => {
      // GIVEN: A step bound to `titel` where the theme declares `title`.
      //
      // This is not a cosmetic mistake and it does not announce itself. The
      // generator emits `--text-h1--font-family: var(--font-titel)`, which
      // resolves to nothing and falls back to the inherited family — so the
      // heading renders at exactly the right size in entirely the wrong face,
      // and nothing looks broken enough to investigate.
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'unknown-face-app',
          design: {
            typeScale: {
              families: { title: { family: 'Bely Display' }, body: { family: 'Inter' } },
              steps: { h1: { size: '4.25rem', font: 'titel' } },
            },
          },
        }),
        'json'
      )

      try {
        // WHEN: The config is validated
        const result = await captureCliCommand('validate', [configPath])

        // THEN: It is refused, naming the step, the unresolvable face AND the
        // faces that do exist — so the fix is readable off the error rather
        // than requiring a trip back to the config.
        expect(result.exitCode).not.toBe(0)
        const output = result.stderr + result.stdout
        expect(output).toContain('design.typeScale.steps.h1.font')
        expect(output).toContain('titel')
        expect(output).toContain('title')
        expect(output).toContain('body')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'APP-DESIGN-013: should refuse a logo path that cannot resolve, and accept one that can',
    { tag: ['@spec', '@domain:design'] },
    async () => {
      // GIVEN: A mark declared with a bare relative path. This is the asset
      // rule the schema exists to enforce: `wordmark.svg` resolves against the
      // CURRENT PAGE, so the same declaration loads `/wordmark.svg` on the home
      // page and `/fr/docs/guide/wordmark.svg` inside the docs zone. A 404 that
      // appears only on some routes is the worst shape a broken asset can have,
      // and there is no way to write a CORRECT bare-relative logo path — so
      // accepting one accepts only mistakes.
      const badPath = await createTempConfigFile(
        JSON.stringify({
          name: 'relative-logo-app',
          design: { logo: { src: 'logos/wordmark.svg', alt: 'Acme' } },
        }),
        'json'
      )

      try {
        // WHEN: The config is validated
        const result = await captureCliCommand('validate', [badPath])

        // THEN: It is refused, and the message names both accepted forms
        // rather than printing a pattern the author has to decode
        expect(result.exitCode).not.toBe(0)
        expect(result.stderr + result.stdout).toContain('root-relative')
      } finally {
        await cleanupTempConfigFile(badPath)
      }

      // GIVEN: The same mark declared root-relative — the form a public website
      // already uses (`/logos/sovrium-horizontal-dark.svg`), and the form that
      // covers a bucket URL too.
      //
      // THE POSITIVE CONTROL, and it is not optional: without it the refusal
      // above would be satisfied by a config that fails for any other reason,
      // including a rule this spec knows nothing about.
      const goodPath = await createTempConfigFile(
        JSON.stringify({
          name: 'rooted-logo-app',
          design: {
            logo: {
              src: '/logos/wordmark-dark.svg',
              srcDark: '/logos/wordmark-light.svg',
              alt: 'Acme',
              minWidth: '96px',
              misuse: ['Never re-colour the mark.'],
            },
          },
        }),
        'json'
      )

      try {
        // WHEN: The valid config is validated
        const result = await captureCliCommand('validate', [goodPath])

        // THEN: It passes
        expect(result.exitCode).toBe(0)
        expect(result.stdout).toContain('Valid configuration: rooted-logo-app')
      } finally {
        await cleanupTempConfigFile(goodPath)
      }
    }
  )

  test(
    'APP-DESIGN-014: should publish the logo, imagery and type scale through the design-system export',
    { tag: ['@spec', '@domain:design'] },
    async () => {
      // GIVEN: A config carrying all three charter surfaces. The tracking on
      // `h1` is declared in `em` deliberately: it is the idiomatic CSS unit and
      // the one value DTCG's `letterSpacing` dimension cannot carry, so it
      // exercises the path where a member is withheld from the token and kept
      // verbatim instead.
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'charter-app',
          design: {
            typeScale: {
              families: { title: { family: 'Bely Display' } },
              steps: {
                body: { size: '1.0625rem', lineHeight: 1.6 },
                h1: {
                  size: '4.25rem',
                  lineHeight: 1.15,
                  weight: 700,
                  letterSpacing: '-0.02em',
                  font: 'title',
                },
              },
            },
            logo: {
              src: '/logos/wordmark-dark.svg',
              srcDark: '/logos/wordmark-light.svg',
              alt: 'Charter',
              clearSpace: 'Leave clear space equal to the height of the mark.',
              misuse: ['Never re-colour the mark.'],
            },
            imagery: { iconSet: 'Lucide', photography: ['No stock photography.'] },
          },
        }),
        'json'
      )

      try {
        // WHEN: The design system is exported for an agent to read
        const result = await captureCliCommand('design-system', [configPath])
        expect(result.exitCode).toBe(0)

        // THEN: The type scale is published as a ladder an author can act on —
        // the utility name matters more than the value, because knowing `h1` is
        // `4.25rem` is less useful than knowing `text-h1` produces it.
        expect(result.stdout).toContain('## Type scale')
        expect(result.stdout).toContain('text-h1')
        expect(result.stdout).toContain('4.25rem')
        expect(result.stdout).toContain('Bely Display')

        // AND: The `em` tracking is reported IN THE LADDER ROW, not merely
        // somewhere in the document. A reader who saw an empty tracking cell
        // would conclude the design has none and write a heading without it —
        // a worse outcome than omitting the column, and the reason the ladder
        // falls back to the verbatim value when DTCG cannot carry the unit.
        //
        // SCOPED TO THE ROW BECAUSE A BARE `toContain` WOULD BE VACUOUS: the "Values
        // kept outside the token tree" section lists `-0.02em` by config path whether
        // or not the ladder row carries it.
        const h1Row = result.stdout.split('\n').find((line) => line.startsWith('| h1 |'))
        expect(h1Row).toBeDefined()
        expect(h1Row).toContain('-0.02em')

        // AND: The same value is ALSO recorded as unmappable, at its exact
        // config path — the author needs to know the browser honours it and the
        // token document cannot carry it.
        expect(result.stdout).toContain('design.typeScale.h1.letterSpacing')

        // AND: The mark and its rules are published
        expect(result.stdout).toContain('## Logo')
        expect(result.stdout).toContain('/logos/wordmark-dark.svg')
        expect(result.stdout).toContain('/logos/wordmark-light.svg')
        expect(result.stdout).toContain('Never re-colour the mark.')

        // AND: So is the imagery register — the section that keeps a brand
        // recognisable on the ~all of an app's surface carrying neither a
        // photograph nor a token.
        expect(result.stdout).toContain('## Imagery')
        expect(result.stdout).toContain('Lucide')
        expect(result.stdout).toContain('No stock photography.')

        // AND: The confidentiality bound is unchanged by the three new
        // sections. Re-asserted HERE rather than trusted, because `logo`
        // introduces the key's first ASSET REFERENCE and an asset path is
        // exactly the kind of value a projection is tempted to resolve against
        // the host it is generated on.
        expect(result.stdout).not.toContain('DATABASE_URL')
        expect(result.stdout).not.toContain('AUTH_SECRET')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'APP-DESIGN-015: should tell an author that the inert font fields are superseded by `design.typeScale`',
    { tag: ['@spec', '@domain:design'] },
    async () => {
      // GIVEN: A config declaring all three fields that validate and then reach
      // (almost) nothing — the usual shape of a font block.
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'superseded-fields-app',
          design: {
            typeScale: {
              families: {
                body: {
                  family: 'Inter',
                  size: '1.0625rem',
                  lineHeight: '1.6',
                  weights: [400, 700],
                },
              },
            },
          },
        }),
        'json'
      )

      try {
        // WHEN: The config is validated
        const result = await captureCliCommand('validate', [configPath])

        // THEN: It PASSES. Refusing them would take an app that boots and stop it
        // booting in exchange for ZERO rendering change — punishing the author for
        // nothing they did. DEC-128 refuses a removed KEY, which is a different thing:
        // there the author's value has a destination, and here it has none because it
        // never did anything.
        expect(result.exitCode).toBe(0)
        expect(result.stdout).toContain('Valid configuration: superseded-fields-app')

        // AND: Each dead field is named by its exact config path, so the author
        // can find the line rather than search the block.
        expect(result.stderr).toContain('design.typeScale.families.body.size')
        expect(result.stderr).toContain('design.typeScale.families.body.lineHeight')
        expect(result.stderr).toContain('design.typeScale.families.body.weights')

        // AND: The notice names the replacement. A notice that says a field is
        // dead and not where the value now goes is a complaint, not guidance.
        expect(result.stderr).toContain('design.typeScale')

        // AND: It says SUPERSEDED, not deprecated. The distinction is
        // load-bearing and is the same one the export's `inert` bucket already
        // argues: "deprecated" means THIS WORKED AND IS GOING AWAY, and these
        // three never worked. Calling them deprecated would tell the author
        // their app renders differently today than it will later, which is
        // false in both directions.
        expect(result.stderr).toContain('Superseded:')

        // AND: The notice stays on stderr, so a caller piping stdout still
        // reads exactly one clean success line.
        expect(result.stdout).not.toContain('Superseded')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  // ==========================================================================
  // `design.zones` — the zone map (DEC-093)
  //
  // The one `design` key that describes ROUTES. A zone is a `pattern`, a `zone`
  // name and an optional `voice`; it carries no accent budget. These specs pin
  // that the key decodes, that it is inert, that the ways an author can write a
  // zone map that cannot mean what it says are refused by name, and that the
  // removed budget field is refused with the fix spelled out.
  // ==========================================================================

  test(
    'APP-DESIGN-016: should boot an app declaring a zone map without changing what it renders',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: An app whose design declares a two-zone map — a gated product
      // zone and a public marketing catch-all — with a per-zone voice override
      // on the one that departs.
      await startServerWithSchema({
        name: 'zone-map-app',
        design: {
          colors: ACCENT_PALETTE,
          voice: {
            pronoun: 'tu',
            avoid: ['No exclamation marks in product chrome.'],
          },
          zones: [
            { pattern: '/admin/*', zone: 'product' },
            {
              pattern: 'everything else',
              zone: 'marketing',
              voice: { pronoun: 'vous', avoid: ['No jargon above the fold.'] },
            },
          ],
        },
        pages: [ACCENT_PAGE],
      })

      // WHEN: The app is loaded
      await page.goto('/')

      // THEN: It serves exactly as it did without the key. The claim is deliberately
      // narrow: a zone map alone decides nothing a page paints (a density step per
      // zone is `design.density.byZone`), so an app that declares one renders
      // indistinguishably from one that does not.
      await expect(page.getByText('Accent eyebrow')).toBeVisible()

      // AND: The tokens declared beside it still reach the stylesheet, so the
      // new key did not displace the old ones
      const css = await (await page.request.get('/assets/output.css')).text()
      expect(css).toContain(SIGNATURE_DECLARATION)
    }
  )

  test(
    'APP-DESIGN-017: should refuse a zone voice override that merely restates the app pronoun',
    { tag: ['@spec', '@domain:design'] },
    async () => {
      // GIVEN: A zone that overrides the pronoun with the value the app already
      // declares — the shape an author writes when transcribing a zone table by
      // hand and filling every column.
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'redundant-zone-pronoun-app',
          design: {
            voice: { pronoun: 'tu' },
            zones: [{ pattern: '/docs/*', zone: 'documentation', voice: { pronoun: 'tu' } }],
          },
        }),
        'json'
      )

      try {
        // WHEN: The config is validated
        const result = await captureCliCommand('validate', [configPath])

        // THEN: It is refused. A second spelling of the same value has no way to
        // stay the same: change `design.voice.pronoun` and the zone silently
        // keeps the old one, on a surface nothing reports. Same reasoning that
        // makes one position per design purpose the whole point of DEC-128.
        expect(result.exitCode).toBe(1)

        // AND: The message names the offending ENTRY by its pattern, so the
        // author can find the line rather than scan the array
        expect(result.stderr).toContain("entry '/docs/*'")
        expect(result.stderr).toContain('already `design.voice.pronoun`')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'APP-DESIGN-018: should refuse a zone voice override when the app declares no `design.voice`',
    { tag: ['@spec', '@domain:design'] },
    async () => {
      // GIVEN: Zone-scoped voice rules with no app-level voice under them.
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'orphan-zone-voice-app',
          design: {
            zones: [{ pattern: '/docs/*', zone: 'documentation', voice: { pronoun: 'vous' } }],
          },
        }),
        'json'
      )

      try {
        // WHEN: The config is validated
        const result = await captureCliCommand('validate', [configPath])

        // THEN: It is refused. A zone voice is a per-FIELD override: declared
        // fields replace the app's, undeclared fields inherit. With no base,
        // every field the zone did not spell out inherits from nothing — so the
        // config's meaning depends on a key that is not there.
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('the app declares no `design.voice`')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'APP-DESIGN-019: should refuse two zone entries claiming the same pattern',
    { tag: ['@spec', '@domain:design'] },
    async () => {
      // GIVEN: The same pattern declared twice under different zones — the
      // shape a merge conflict resolved by keeping both sides produces.
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'duplicate-zone-pattern-app',
          design: {
            zones: [
              { pattern: '/docs/*', zone: 'documentation' },
              { pattern: '/docs/*', zone: 'marketing' },
            ],
          },
        }),
        'json'
      )

      try {
        // WHEN: The config is validated
        const result = await captureCliCommand('validate', [configPath])

        // THEN: It is refused rather than resolved by position. Entries rank by
        // SPECIFICITY, not declaration order, so two identical patterns are
        // exactly equally specific and the winner is whichever the ranking
        // happens to reach first — here the difference is which zone's voice and
        // density govern the docs, decided by nothing.
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain("declares the pattern '/docs/*' twice")
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'APP-DESIGN-020: should REFUSE the removed `accentBudget` on a zone entry, saying nothing replaces it',
    { tag: ['@spec', '@domain:design'] },
    async () => {
      // GIVEN: A zone map carrying the removed budget field. The key is assembled
      // from pieces so no migration sweep over this file rewrites the very input the
      // assertion refuses.
      const removedKey = ['accent', 'Budget'].join('')
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'removed-zone-budget-app',
          design: {
            zones: [{ pattern: '/pricing', zone: 'marketing', [removedKey]: 'public' }],
          },
        }),
        'json'
      )

      try {
        // WHEN: The config is validated
        const result = await captureCliCommand('validate', [configPath])

        // THEN: It is refused, and the message says what a zone IS and that the fix is
        // a deletion. A bare "unknown property" would leave the author hunting for the
        // key's new home, and it has none.
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('`accentBudget` has been removed from `design.zones[]`')
        expect(result.stderr).toContain('a zone is now `pattern`, `zone` and `voice`')
        expect(result.stderr).toContain('Delete the key; no replacement is needed.')

        // AND: the location names the entry, so a long zone map is not scanned
        expect(result.stderr).toContain('design.zones[0]')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'APP-DESIGN-021: should accept a zone entry declaring only `pattern`, `zone` and `voice`',
    { tag: ['@spec', '@domain:design'] },
    async () => {
      // GIVEN: The same zone map in its current shape — including a zone named
      // `marketing`. This is the positive control for APP-DESIGN-020: without it,
      // that spec would still pass if the zone map refused every entry outright.
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'current-zone-map-app',
          design: {
            voice: { pronoun: 'tu' },
            zones: [
              { pattern: '/docs/*', zone: 'documentation' },
              { pattern: '/pricing', zone: 'marketing', voice: { pronoun: 'vous' } },
            ],
          },
        }),
        'json'
      )

      try {
        // WHEN: The config is validated
        const result = await captureCliCommand('validate', [configPath])

        // THEN: It passes — the zone name decides nothing on its own
        expect(result.exitCode).toBe(0)
        expect(result.stdout).toContain('Valid configuration: current-zone-map-app')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  // ==========================================================================
  // THE SHAPE AND DEPTH FOUNDATIONS REACH THE COMPONENTS THAT SPEND THEM
  //
  // A design foundation is only real if the components spend it. `design.radius`
  // and `design.elevation` are declared, decoded, and emitted as `--radius-*` /
  // `--shadow-*`, which is what makes the `rounded-md` and `shadow-lg` utilities
  // author-overridable. What decides a button's corner is whichever variable its
  // RECIPE names, and that is the whole hazard: a recipe naming a variable the
  // engine does not emit silently keeps its own fallback.
  //
  // Both specs are built the same way, around a CONTROL: the same app is booted
  // twice, once with the declaration and once without. Without the control an
  // assertion cannot tell "the author's value arrived" from "the platform
  // default happens to equal it", and the Design Token Drift gate holds each
  // recipe's inline fallback equal to the platform default precisely so the
  // zero-config appearance is right — which is what makes the whole failure
  // invisible until somebody overrides.
  //
  // ==========================================================================

  test(
    'APP-DESIGN-022: should let a declared `design.radius` step decide the corner a component recipe paints',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // A button of each shape the recipe rounds differently: the default
      // variant takes base-nova's `lg` step (`rounded-lg`), the `fab` takes `full`.
      const buttons = [
        {
          type: 'button' as const,
          content: 'Save',
          props: { 'data-testid': 'default-button' },
        },
        {
          type: 'button' as const,
          variant: 'fab' as const,
          content: '+',
          props: { 'data-testid': 'fab-button' },
        },
      ]
      const radiiOf = async (): Promise<{ base: string; full: string }> => {
        await page.goto('/')
        await expect(page.getByTestId('default-button')).toBeVisible()
        return {
          base: await page
            .getByTestId('default-button')
            .evaluate((el) => window.getComputedStyle(el).borderRadius),
          full: await page
            .getByTestId('fab-button')
            .evaluate((el) => window.getComputedStyle(el).borderRadius),
        }
      }

      // GIVEN: the app with NO radius declared — the control.
      await startServerWithSchema({
        name: 'radius-control-app',
        design: { colors: ACCENT_PALETTE },
        pages: [{ ...ACCENT_PAGE, components: buttons }],
      })

      // THEN: the buttons take the platform ladder, which is what the recipe
      // inlines as its fallback. Recorded rather than asserted as literals: the
      // point is that the next boot MOVES these, not what they happen to be.
      const platform = await radiiOf()
      expect(platform.base).not.toBe('')
      expect(platform.full).not.toBe('')

      // WHEN: the same app declares the two steps the recipe spends.
      //
      // `17px` and `21px` are chosen so no reading of them can have come from
      // the platform: the v1 ladder is 0/2/4/6/8/12/9999px, and neither value is
      // a substring of any of those — the trap APP-DESIGN-009 records, where a
      // probe's `99px` matched inside `9999px`. They also differ from each
      // other, so a fix that hard-wires one step cannot satisfy both.
      await startServerWithSchema({
        name: 'radius-recipe-app',
        design: { colors: ACCENT_PALETTE, radius: { lg: '17px', full: '21px' } },
        pages: [{ ...ACCENT_PAGE, components: buttons }],
      })

      // THEN: the declaration decides the corner. The recipe is the only thing
      // painting it, so if the declaration does not reach the recipe the button
      // keeps the platform value the control just recorded.
      const declared = await radiiOf()
      expect(declared.base).toBe('17px')
      expect(declared.full).toBe('21px')
      expect(declared.base).not.toBe(platform.base)
      expect(declared.full).not.toBe(platform.full)
    }
  )

  test(
    'APP-DESIGN-023: should let a declared `design.elevation` level decide the shadow a component recipe casts',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // The `fab` is the one button variant that genuinely floats, and so the
      // only one whose recipe reads an elevation token at all.
      const fab = [
        {
          type: 'button' as const,
          variant: 'fab' as const,
          content: '+',
          props: { 'data-testid': 'fab-button' },
        },
      ]
      const shadowOf = async (): Promise<string> => {
        await page.goto('/')
        await expect(page.getByTestId('fab-button')).toBeVisible()
        return page
          .getByTestId('fab-button')
          .evaluate((el) => window.getComputedStyle(el).boxShadow)
      }

      // GIVEN: the app with NO elevation declared — the control.
      await startServerWithSchema({
        name: 'elevation-control-app',
        design: { colors: ACCENT_PALETTE },
        pages: [{ ...ACCENT_PAGE, components: fab }],
      })

      // THEN: the fab casts the recipe's own fallback — a soft black drop at
      // 6% alpha. Asserting it is a real shadow rather than the exact string
      // keeps this half on "a floating button floats" rather than on Tailwind's
      // shadow-composition serialisation, which is not this spec's contract.
      const platform = await shadowOf()
      expect(platform).not.toBe('none')
      expect(platform).toContain('rgba(0, 0, 0, 0.06)')

      // WHEN: the same app declares the `md` level.
      //
      // A solid red ring rather than a blurred drop: a spread with no blur
      // survives the browser's normalisation as an unambiguous string, and the
      // colour appears nowhere in the platform's four levels, which are all
      // black at low alpha.
      await startServerWithSchema({
        name: 'elevation-recipe-app',
        design: { colors: ACCENT_PALETTE, elevation: { md: '0 0 0 5px rgb(255 0 0)' } },
        pages: [{ ...ACCENT_PAGE, components: fab }],
      })

      // THEN: the declared level is what the button casts.
      const declared = await shadowOf()
      expect(declared).toContain('rgb(255, 0, 0)')
      expect(declared).toContain('5px')

      // AND: it REPLACES the platform level rather than layering over it — the
      // clause that makes this a contract about the author's value winning
      // rather than merely about a red shadow being present somewhere.
      expect(declared).not.toContain('rgba(0, 0, 0, 0.06)')
    }
  )

  test(
    'APP-DESIGN-024: should REFUSE the retired `design.radius` key `DEFAULT`, naming the replacement step',
    { tag: ['@spec', '@domain:design'] },
    async () => {
      // GIVEN: A radius scale on the retired reserved key.
      //
      // `DEFAULT` was the one radius name that did not become `--radius-<name>`: it
      // emitted the bare `--radius` variable, mirroring Tailwind's convention that a
      // scale has an unsuffixed member. `var(--radius)` is read by NOTHING: every
      // component recipe spends a named step, so the key would draw no corner
      // anywhere.
      //
      // Refused rather than left alone because a silently inert key is worse
      // than a refused one: it reads as a shape decision that was made, and is
      // in fact a shape decision that went nowhere.
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'retired-default-radius-app',
          design: { radius: { DEFAULT: '0.5rem', full: '9999px' } },
        }),
        'json'
      )

      try {
        // WHEN: The config is validated
        const result = await captureCliCommand('validate', [configPath])

        // THEN: It is refused, by NAME and with the replacement named. The
        // second assertion is the load-bearing one: dropping `DEFAULT` from the
        // key grammar alone would already fail the config, with the generic
        // "not a usable key" hint — which tells an author that `DEFAULT` is not
        // kebab-case and leaves them to work out which step to write instead.
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('DEFAULT')
        expect(result.stderr).toContain('base')
        expect(result.stderr).not.toContain('which is not a usable key')
        expect(result.stdout).not.toContain('Valid configuration')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'APP-DESIGN-025: should still accept a radius scale of named steps once `DEFAULT` is gone',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // The positive control for APP-DESIGN-024. A refusal spec on its own
      // cannot distinguish "the retired key is refused" from "the whole radius
      // foundation stopped decoding" — both make the neighbour red. This boots
      // a scale carrying every OTHER shape of key the grammar allows and reads
      // one of them back off a rendered corner.

      // GIVEN: a radius scale of named steps only, one of them spent by a page
      await startServerWithSchema({
        name: 'named-radius-app',
        design: { radius: { none: '0', sm: '0.125rem', base: '0.25rem', '2xl': '1rem' } },
        pages: [
          {
            id: '1',
            name: 'home',
            path: '/',
            components: [
              {
                type: 'text',
                element: 'p',
                props: { className: 'rounded-2xl', 'data-testid': 'rounded-copy' },
                content: 'Rounded copy',
              },
            ],
          },
        ],
      })

      // WHEN: the page is opened
      await page.goto('/')

      // THEN: the `2xl` step reaches the element it was declared for
      await expect(page.getByTestId('rounded-copy')).toHaveCSS('border-radius', '16px')
    }
  )

  // ==========================================================================
  // DENSITY — which step a page runs at
  //
  // `design.density` declares a ladder, a default step and a step per zone, and
  // the page's step is written as `data-density` on `<html>`. These specs pin
  // the chosen step on the DOCUMENT and on the PAINT — an attribute alone could
  // be written and match nothing, and a padding alone could come from a
  // different selector.
  // ==========================================================================

  test(
    'APP-DESIGN-026: should run every page at the declared `design.density.default` step',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an intranet whose author picked the roomier `cozy` step for the
      // whole app, across two pages
      await startServerWithSchema({
        name: 'intranet-cozy',
        design: { density: { default: 'cozy', steps: INTRANET_DENSITY_STEPS } },
        pages: [
          staffDirectoryPage('1', '/', 'Staff directory'),
          staffDirectoryPage('2', '/teams', 'Teams'),
        ],
      })

      for (const path of ['/', '/teams']) {
        // WHEN: a visitor opens the page
        await page.goto(path)

        // THEN: the document declares the chosen step
        await expect(page.locator('html')).toHaveAttribute('data-density', 'cozy')

        // AND: the table rows are padded by the author's cozy step (9px), not by the
        // compact step (5px)
        await expect(page.locator('td').first()).toHaveCSS('padding-top', '9px')
      }
    }
  )

  test(
    'APP-DESIGN-027: should run a page at the compact step when the app declares no density',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // The positive control for APP-DESIGN-026: writing the attribute on every page
      // must not move an app that never asked for a step. Its rows keep the compact
      // 5px.

      // GIVEN: an app declaring no `design.density` at all
      await startServerWithSchema({
        name: 'intranet-no-density',
        pages: [staffDirectoryPage('1', '/', 'Staff directory')],
      })

      // WHEN: a visitor opens the page
      await page.goto('/')

      // THEN: the document names the step it runs at — compact
      await expect(page.locator('html')).toHaveAttribute('data-density', 'compact')

      // AND: the table rows keep the compact padding
      await expect(page.locator('td').first()).toHaveCSS('padding-top', '5px')
    }
  )

  test(
    'APP-DESIGN-028: should run a zone at its `design.density.byZone` step and every other page at the default',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: an intranet with a public welcome page and a signed-in workspace.
      // The public zone reads at the roomy step; the workspace has no entry in
      // `byZone`, so it falls back to the app default, compact. The public zone
      // is the catch-all rather than `/`: a zone owns its pattern and everything
      // below it, so `/` would govern the workspace too, and the two steps
      // this spec tells apart would collapse into one.
      await startServerWithSchema({
        name: 'intranet-zoned',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        design: {
          zones: [
            { pattern: '/app/*', zone: 'workspace' },
            { pattern: 'everything else', zone: 'public' },
          ],
          density: {
            default: 'compact',
            steps: INTRANET_DENSITY_STEPS,
            byZone: { public: 'roomy' },
          },
        },
        pages: [
          staffDirectoryPage('1', '/', 'Welcome to the intranet'),
          staffDirectoryPage('2', '/app/requests', 'Open requests', 'authenticated'),
        ],
      })
      await createAuthenticatedUser({
        email: 'camille.durand@example.com',
        password: 'SecurePass123!',
        name: 'Camille Durand',
      })

      // WHEN: the signed-in employee opens the public welcome page
      await page.goto('/')

      // THEN: it runs at the public zone step — roomy, from the author ladder
      await expect(page.locator('html')).toHaveAttribute('data-density', 'roomy')
      await expect(page.locator('td').first()).toHaveCSS('padding-top', '15px')

      // WHEN: the same employee opens a workspace page
      await page.goto('/app/requests')
      await expect(page.getByRole('heading', { name: 'Open requests' })).toBeVisible()

      // THEN: it runs at the app default, compact
      await expect(page.locator('html')).toHaveAttribute('data-density', 'compact')
      await expect(page.locator('td').first()).toHaveCSS('padding-top', '5px')
    }
  )

  test(
    'APP-DESIGN-029: should REFUSE a `design.density.default` step that is not on the ladder, naming the path',
    { tag: ['@spec', '@domain:design'] },
    async () => {
      // GIVEN: a default step spelled `cosy` — the near miss an author types
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'intranet-misspelled-density',
          design: { density: { default: 'cosy', steps: INTRANET_DENSITY_STEPS } },
        }),
        'json'
      )

      try {
        // WHEN: the config is validated
        const result = await captureCliCommand('validate', [configPath])

        // THEN: it is refused, quoting the bad value and the key that holds it,
        // and listing the three steps an author may write instead
        const output = `${result.stdout}\n${result.stderr}`
        expect(result.exitCode).toBe(1)
        expect(output).toContain('cosy')
        expect(output).toContain('["density"]["default"]')
        expect(output).toContain('"roomy"')
        expect(result.stdout).not.toContain('Valid configuration')
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ONE optimized test verifying the `design` key works end to end.
  // Covers: alias parity in both directions, the deprecation notice, every
  // cross-key refusal, the malformed-key rescue, the full voice layer, the
  // pinned inert font field, and the zone map with its four refusals.
  //
  // MULTI-CONFIG BY NECESSITY, not by oversight. Five of the eight specs assert
  // a REFUSAL, and each needs its own deliberately-wrong config — they cannot
  // be merged into one comprehensive schema, because a config carrying all five
  // mistakes would fail on the first and prove nothing about the other four.
  // The boot steps are merged; the validate steps stay one config each.
  // ==========================================================================
  test(
    'APP-DESIGN-REGRESSION: an author can declare a design system, migrate off the alias, and have every mistake named',
    { tag: ['@regression', '@domain:design'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      executeQuery,
    }) => {
      test.setTimeout(70_000)

      await test.step('Setup: boot an app whose whole design system lives under `design`', async () => {
        await startServerWithSchema({
          name: 'design-regression-app',
          components: [
            {
              name: 'section-header',
              type: 'container',
              children: [{ type: 'text', element: 'h2', content: '$title' }],
            },
          ],
          design: {
            colors: ACCENT_PALETTE,
            typeScale: { families: { body: { family: 'Inter', lineHeight: '1.9' } } },
            principles: ['Restraint over ornament'],
            voice: {
              personality: ['warm', 'direct'],
              pronoun: 'tu',
              prefer: ['Lead a CTA with its verb.'],
              avoid: ['No exclamation marks in product chrome.'],
              tone: { error: 'State the constraint, then offer two ways forward.' },
            },
            colorRoles: {
              signature: { usage: 'One accent per viewport.', pairsWith: 'signature-fg' },
            },
            zones: [
              { pattern: '/admin/*', zone: 'product' },
              {
                pattern: 'everything else',
                zone: 'marketing',
                voice: { pronoun: 'vous', avoid: ['No jargon above the fold.'] },
              },
            ],
          },
          pages: [ACCENT_PAGE],
        })
      })

      await test.step('APP-DESIGN-001: the removed top-level `theme` is refused by name', async () => {
        const css = await (await page.request.get('/assets/output.css')).text()
        expect(css).toContain(SIGNATURE_DECLARATION)

        const configPath = await createTempConfigFile(
          JSON.stringify({ name: 'removed-theme-app', theme: { colors: ACCENT_PALETTE } }),
          'json'
        )
        try {
          const result = await captureCliCommand('validate', [configPath])
          expect(result.exitCode).toBe(1)
          expect(result.stderr).toContain('`theme` has been removed')
          expect(result.stderr).toContain('`design.colors`')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('APP-DESIGN-007: the voice layer boots without affecting rendering', async () => {
        await page.goto('/')
        await expect(page.getByText('Accent eyebrow')).toBeVisible()
      })

      await test.step('APP-DESIGN-008: the declared face `lineHeight` still reaches no CSS variable', async () => {
        const css = await (await page.request.get('/assets/output.css')).text()
        expect(css).toContain('--font-body:')
        expect(css).not.toContain('--font-body-line-height')
      })

      await test.step('APP-DESIGN-003: `design.scales` is refused, naming the split', async () => {
        const configPath = await createTempConfigFile(
          JSON.stringify({
            name: 'removed-scales-app',
            design: { scales: { spacing: { '4': '1rem' } } },
          }),
          'json'
        )
        try {
          const result = await captureCliCommand('validate', [configPath])
          expect(result.exitCode).toBe(1)
          expect(result.stderr).toContain('`design.scales` has been removed and split')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('APP-DESIGN-002: the removed `design.theme` block is refused too', async () => {
        const configPath = await createTempConfigFile(
          JSON.stringify({
            name: 'removed-design-theme-app',
            design: { theme: { colors: { signature: '#6b7f5e' } } },
          }),
          'json'
        )
        try {
          const result = await captureCliCommand('validate', [configPath])
          expect(result.exitCode).toBe(1)
          expect(result.stderr).toContain('`design.theme` has been removed')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('APP-DESIGN-004: a colour role naming an undeclared token is refused', async () => {
        const configPath = await createTempConfigFile(
          JSON.stringify({
            name: 'unknown-colour-role-app',
            design: {
              colors: ACCENT_PALETTE,
              colorRoles: { 'signature-foreground': { usage: 'Accent text.' } },
            },
          }),
          'json'
        )
        try {
          const result = await captureCliCommand('validate', [configPath])
          expect(result.exitCode).toBe(1)
          expect(result.stderr).toContain("colour 'signature-foreground'")
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('APP-DESIGN-005: a `design.components` key that is not an engine type is refused', async () => {
        const configPath = await createTempConfigFile(
          JSON.stringify({
            name: 'stale-component-guidance-app',
            components: [
              {
                name: 'section-header',
                type: 'container',
                guidance: { usage: 'A titled band.' },
                children: [{ type: 'text', element: 'h2', content: '$title' }],
              },
            ],
            design: { components: { 'section-heading': { usage: 'A titled band.' } } },
          }),
          'json'
        )
        try {
          const result = await captureCliCommand('validate', [configPath])
          expect(result.exitCode).toBe(1)
          expect(result.stderr).toContain('section-heading')
          expect(result.stdout).not.toContain('Valid configuration')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('APP-DESIGN-006: a malformed colour-role key is named, not swallowed', async () => {
        const configPath = await createTempConfigFile(
          JSON.stringify({
            name: 'shouty-colour-role-app',
            design: {
              colors: ACCENT_PALETTE,
              colorRoles: { Signature: { usage: 'Accent fill.' } },
            },
          }),
          'json'
        )
        try {
          const result = await captureCliCommand('validate', [configPath])
          expect(result.exitCode).toBe(1)
          // The key is named, under the record that declares it
          expect(result.stderr).toContain("'Signature'")
          expect(result.stderr).toContain('design.colorRoles')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      // ─── THE CHARTER SURFACES (DEC-091) ─────────────────────────────────
      // The boot steps merge into the one server above; the three refusals
      // below each need their own deliberately-wrong config, for the same
      // reason the five earlier ones do — a config carrying every mistake
      // fails on the first and proves nothing about the rest.

      await test.step('APP-DESIGN-009 / APP-DESIGN-010: the type scale emits a usable utility and exports as a ladder', async () => {
        const configPath = await createTempConfigFile(
          JSON.stringify({
            name: 'charter-scale-app',
            design: {
              typeScale: {
                families: { title: { family: 'Inter', size: '7.75rem', lineHeight: '1.85' } },
                steps: {
                  caption: { size: '0.8125rem' },
                  h1: {
                    size: '4.25rem',
                    lineHeight: 1.15,
                    weight: 700,
                    letterSpacing: '-0.02em',
                    font: 'title',
                  },
                  display: { size: '6.5rem' },
                  body: { size: '1.0625rem' },
                },
              },
            },
          }),
          'json'
        )
        try {
          const result = await captureCliCommand('design-system', [configPath])
          expect(result.exitCode).toBe(0)

          // Exported largest-first, whatever order the author wrote
          const ladderSteps = new Set(['display', 'h1', 'body', 'caption'])
          const rows = result.stdout
            .split('\n')
            .map((line) => line.split('|')[1]?.trim() ?? '')
            .filter((step) => ladderSteps.has(step))
          expect(rows).toEqual(['display', 'h1', 'body', 'caption'])

          // The utility name is what an author acts on
          expect(result.stdout).toContain('text-h1')

          // The `em` tracking rides in the ladder row itself, not merely somewhere in
          // the document — a loose match would be satisfied by the unmappable section
          // alone.
          const h1Row = result.stdout.split('\n').find((line) => line.startsWith('| h1 |'))
          expect(h1Row).toContain('-0.02em')

          // The superseded fields are still reported as reaching nothing
          expect(result.stdout).toContain('design.typeScale.families.title.lineHeight')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('APP-DESIGN-011: a mistyped type-scale step is named, not silently dropped', async () => {
        const configPath = await createTempConfigFile(
          JSON.stringify({
            name: 'mistyped-step-regression-app',
            design: { typeScale: { steps: { h1: { size: '4.25rem' }, h7: { size: '0.75rem' } } } },
          }),
          'json'
        )
        try {
          const result = await captureCliCommand('validate', [configPath])
          expect(result.exitCode).not.toBe(0)
          expect(result.stderr + result.stdout).toContain('h7')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('APP-DESIGN-012: a type-scale step naming an undeclared face is refused', async () => {
        const configPath = await createTempConfigFile(
          JSON.stringify({
            name: 'unknown-face-regression-app',
            design: {
              typeScale: {
                families: { title: { family: 'Bely Display' } },
                steps: { h1: { size: '4.25rem', font: 'titel' } },
              },
            },
          }),
          'json'
        )
        try {
          const result = await captureCliCommand('validate', [configPath])
          expect(result.exitCode).not.toBe(0)
          expect(result.stderr + result.stdout).toContain('design.typeScale.steps.h1.font')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('APP-DESIGN-013: an unresolvable logo path is refused', async () => {
        const configPath = await createTempConfigFile(
          JSON.stringify({
            name: 'relative-logo-regression-app',
            design: { logo: { src: 'logos/wordmark.svg', alt: 'Acme' } },
          }),
          'json'
        )
        try {
          const result = await captureCliCommand('validate', [configPath])
          expect(result.exitCode).not.toBe(0)
          expect(result.stderr + result.stdout).toContain('root-relative')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('APP-DESIGN-014 / APP-DESIGN-015: the charter publishes, and the superseded fields are announced', async () => {
        const configPath = await createTempConfigFile(
          JSON.stringify({
            name: 'charter-regression-app',
            design: {
              typeScale: {
                families: {
                  body: {
                    family: 'Inter',
                    size: '1.0625rem',
                    lineHeight: '1.6',
                    weights: [400, 700],
                  },
                },
              },
              logo: {
                src: '/logos/wordmark-dark.svg',
                srcDark: '/logos/wordmark-light.svg',
                alt: 'Charter',
                misuse: ['Never re-colour the mark.'],
              },
              imagery: { iconSet: 'Lucide', photography: ['No stock photography.'] },
            },
          }),
          'json'
        )
        try {
          // APP-DESIGN-015: the config PASSES — these fields are shipped
          // contract — and the author is told where the value now goes.
          const validation = await captureCliCommand('validate', [configPath])
          expect(validation.exitCode).toBe(0)
          expect(validation.stderr).toContain('Superseded:')
          expect(validation.stderr).toContain('design.typeScale')
          expect(validation.stdout).not.toContain('Superseded')

          // APP-DESIGN-014: the charter sections reach the export
          const exported = await captureCliCommand('design-system', [configPath])
          expect(exported.exitCode).toBe(0)
          expect(exported.stdout).toContain('## Logo')
          expect(exported.stdout).toContain('/logos/wordmark-light.svg')
          expect(exported.stdout).toContain('## Imagery')
          expect(exported.stdout).toContain('Lucide')

          // The confidentiality bound survives the three new sections
          expect(exported.stdout).not.toContain('AUTH_SECRET')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('APP-DESIGN-016: the declared zone map is inert — the app renders unchanged', async () => {
        // The zone map booted in Setup above: the app renders indistinguishably from
        // one that declares no zones.
        await page.goto('/')
        await expect(page.getByText('Accent eyebrow')).toBeVisible()
      })

      await test.step('APP-DESIGN-017: a zone pronoun restating the app pronoun is refused', async () => {
        const configPath = await createTempConfigFile(
          JSON.stringify({
            name: 'redundant-zone-pronoun-regression-app',
            design: {
              voice: { pronoun: 'tu' },
              zones: [{ pattern: '/docs/*', zone: 'documentation', voice: { pronoun: 'tu' } }],
            },
          }),
          'json'
        )
        try {
          const result = await captureCliCommand('validate', [configPath])
          expect(result.exitCode).toBe(1)
          expect(result.stderr).toContain("entry '/docs/*'")
          expect(result.stderr).toContain('already `design.voice.pronoun`')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('APP-DESIGN-018: a zone voice with no `design.voice` base is refused', async () => {
        const configPath = await createTempConfigFile(
          JSON.stringify({
            name: 'orphan-zone-voice-regression-app',
            design: {
              zones: [{ pattern: '/docs/*', zone: 'documentation', voice: { pronoun: 'vous' } }],
            },
          }),
          'json'
        )
        try {
          const result = await captureCliCommand('validate', [configPath])
          expect(result.exitCode).toBe(1)
          expect(result.stderr).toContain('the app declares no `design.voice`')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('APP-DESIGN-019: two zone entries claiming one pattern are refused', async () => {
        const configPath = await createTempConfigFile(
          JSON.stringify({
            name: 'duplicate-zone-pattern-regression-app',
            design: {
              zones: [
                { pattern: '/docs/*', zone: 'documentation' },
                { pattern: '/docs/*', zone: 'marketing' },
              ],
            },
          }),
          'json'
        )
        try {
          const result = await captureCliCommand('validate', [configPath])
          expect(result.exitCode).toBe(1)
          expect(result.stderr).toContain("declares the pattern '/docs/*' twice")
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('APP-DESIGN-020 / APP-DESIGN-021: the removed zone budget is refused, the current zone shape is not', async () => {
        // Both halves in one step on purpose: the refusal proves the removed
        // key is named, and the acceptance proves the zone map itself still
        // decodes, so the refusal is about the key rather than the entry.
        const removedKey = ['accent', 'Budget'].join('')
        const removedPath = await createTempConfigFile(
          JSON.stringify({
            name: 'removed-zone-budget-regression-app',
            design: {
              zones: [{ pattern: '/pricing', zone: 'marketing', [removedKey]: 'public' }],
            },
          }),
          'json'
        )
        try {
          const refused = await captureCliCommand('validate', [removedPath])
          expect(refused.exitCode).toBe(1)
          expect(refused.stderr).toContain('`accentBudget` has been removed from `design.zones[]`')
          expect(refused.stderr).toContain('Delete the key; no replacement is needed.')
        } finally {
          await cleanupTempConfigFile(removedPath)
        }

        const currentPath = await createTempConfigFile(
          JSON.stringify({
            name: 'current-zone-map-regression-app',
            design: {
              voice: { pronoun: 'tu' },
              zones: [
                { pattern: '/docs/*', zone: 'documentation' },
                { pattern: '/pricing', zone: 'marketing', voice: { pronoun: 'vous' } },
              ],
            },
          }),
          'json'
        )
        try {
          const accepted = await captureCliCommand('validate', [currentPath])
          expect(accepted.exitCode).toBe(0)
          expect(accepted.stdout).toContain('Valid configuration: current-zone-map-regression-app')
        } finally {
          await cleanupTempConfigFile(currentPath)
        }
      })

      await test.step('APP-DESIGN-022 / APP-DESIGN-023: the shape and depth foundations reach the recipes that spend them', async () => {
        // One boot for both axes: unlike the refusals above, these are paint
        // assertions on a rendered page, so a single config carrying both
        // declarations exercises both without hiding either.
        await startServerWithSchema({
          name: 'shape-and-depth-regression-app',
          design: {
            colors: ACCENT_PALETTE,
            radius: { lg: '17px', full: '21px' },
            elevation: { md: '0 0 0 5px rgb(255 0 0)' },
          },
          pages: [
            {
              ...ACCENT_PAGE,
              components: [
                {
                  type: 'button' as const,
                  content: 'Save',
                  props: { 'data-testid': 'default-button' },
                },
                {
                  type: 'button' as const,
                  variant: 'fab' as const,
                  content: '+',
                  props: { 'data-testid': 'fab-button' },
                },
              ],
            },
          ],
        })
        await page.goto('/')
        await expect(page.getByTestId('default-button')).toBeVisible()

        const defaultRadius = await page
          .getByTestId('default-button')
          .evaluate((el) => window.getComputedStyle(el).borderRadius)
        expect(defaultRadius).toBe('17px')

        const fabStyle = await page.getByTestId('fab-button').evaluate((el) => ({
          radius: window.getComputedStyle(el).borderRadius,
          shadow: window.getComputedStyle(el).boxShadow,
        }))
        expect(fabStyle.radius).toBe('21px')
        expect(fabStyle.shadow).toContain('rgb(255, 0, 0)')
      })

      await test.step('APP-DESIGN-025: a radius scale of named steps is still accepted', async () => {
        // Runs BEFORE the refusal below, and is its control: a refusal step on
        // its own cannot tell the retired key being refused from the whole
        // radius foundation having stopped decoding.
        await startServerWithSchema({
          name: 'named-radius-regression-app',
          design: { radius: { none: '0', sm: '0.125rem', base: '0.25rem', '2xl': '1rem' } },
          pages: [
            {
              ...ACCENT_PAGE,
              components: [
                {
                  type: 'text' as const,
                  element: 'p' as const,
                  props: { className: 'rounded-2xl', 'data-testid': 'rounded-copy' },
                  content: 'Rounded copy',
                },
              ],
            },
          ],
        })
        await page.goto('/')
        await expect(page.getByTestId('rounded-copy')).toHaveCSS('border-radius', '16px')
      })

      await test.step('APP-DESIGN-024: the retired radius key `DEFAULT` is refused by name', async () => {
        const configPath = await createTempConfigFile(
          JSON.stringify({
            name: 'retired-default-radius-regression-app',
            design: { radius: { DEFAULT: '0.5rem', full: '9999px' } },
          }),
          'json'
        )
        try {
          const result = await captureCliCommand('validate', [configPath])
          expect(result.exitCode).toBe(1)
          expect(result.stderr).toContain('DEFAULT')
          expect(result.stderr).toContain('base')
          expect(result.stderr).not.toContain('which is not a usable key')
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      // ── Story: APP-DESIGN-DENSITY-REGRESSION ──
      {
        await test.step('APP-DESIGN-DENSITY-REGRESSION: an app chooses its density step and every page runs at it — APP-DESIGN-027: an app with no density runs every page at compact', async () => {
          await startServerWithSchema(
            {
              name: 'intranet-no-density-regression',
              pages: [staffDirectoryPage('1', '/', 'Staff directory')],
            },
            { freshDatabase: true }
          )
          await page.goto('/')
          await expect(page.locator('html')).toHaveAttribute('data-density', 'compact')
          await expect(page.locator('td').first()).toHaveCSS('padding-top', '5px')
        })

        await test.step('APP-DESIGN-026 / APP-DESIGN-028: the default step and a zone step each reach their pages', async () => {
          await startServerWithSchema({
            name: 'intranet-zoned-regression',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            // Served by -042's fixed half, on this same boot
            tables: CLIENT_PORTAL_TABLES,
            forms: CLIENT_PORTAL_FORMS,
            design: {
              zones: [
                { pattern: '/app/*', zone: 'workspace' },
                { pattern: 'everything else', zone: 'public' },
              ],
              density: {
                default: 'cozy',
                steps: INTRANET_DENSITY_STEPS,
                byZone: { public: 'roomy' },
              },
            },
            pages: [
              staffDirectoryPage('1', '/', 'Welcome to the intranet'),
              staffDirectoryPage('2', '/app/requests', 'Open requests', 'authenticated'),
              // Served by the next step, on this same boot: a page of controls
              // under the roomy step, whose 44px field height must not reach them.
              { id: '3', name: 'controls', path: '/controls', components: CONTROL_SAMPLER },
              { id: '4', name: 'invoice', path: '/invoice', components: INVOICE_DATE_FIELDS },
              clientPortalPage('5', '/portal'),
              { id: '6', name: 'dispatch', path: '/dispatch', components: DISPATCH_BOARD },
              { id: '7', name: 'stock-room', path: '/stock-room', components: STOCK_ROOM },
            ],
          })
          await createAuthenticatedUser({
            email: 'yanis.belkacem@example.com',
            password: 'SecurePass123!',
            name: 'Yanis Belkacem',
          })

          await page.goto('/')
          await expect(page.locator('html')).toHaveAttribute('data-density', 'roomy')
          await expect(page.locator('td').first()).toHaveCSS('padding-top', '15px')

          await page.goto('/app/requests')
          await expect(page.getByRole('heading', { name: 'Open requests' })).toBeVisible()
          await expect(page.locator('html')).toHaveAttribute('data-density', 'cozy')
          await expect(page.locator('td').first()).toHaveCSS('padding-top', '9px')
        })

        await test.step('APP-DESIGN-036: a ladder that does not ask to size controls leaves them at their built-in size', async () => {
          await page.goto('/controls')
          await expect(page.locator('html')).toHaveAttribute('data-density', 'roomy')
          const { button, field, select } = samplerControls(page)
          expect(await sizeOf(button)).toEqual({ height: 32, fontSize: '14px' })
          expect(await sizeOf(field)).toEqual({ height: 32, fontSize: '14px' })
          expect(await sizeOf(select)).toEqual({ height: 32, fontSize: '14px' })
        })

        await test.step('APP-DESIGN-044: under fixed controls a date field keeps its built-in size beside a text field', async () => {
          await page.goto('/invoice')
          expect(await measureInvoiceDateFields(page)).toEqual({
            field: { height: 32, fontSize: '14px' },
            dueDate: { height: 36, fontSize: '16px' },
          })
        })

        await test.step('APP-DESIGN-042: under fixed controls the buttons components draw for themselves keep their built-in size', async () => {
          await executeQuery(SEED_CUSTOMERS)
          expect(await measurePortalButtons(page, '/portal')).toEqual(BUILT_IN_PORTAL_BUTTONS)
        })

        await test.step('APP-DESIGN-045: under fixed controls a popover trigger, the grid View trigger and a grip keep their built-in size', async () => {
          expect(await measureDispatchBoard(page, '/dispatch')).toEqual({
            filters: { height: 32, fontSize: '14px' },
            columns: { height: 28, fontSize: '12.8px' },
            view: { height: 32, fontSize: '12.8px' },
            grip: { height: 24, width: 24 },
          })
        })

        await test.step("APP-DESIGN-046: under fixed controls a toast's Retry and dismiss stay as drawn", async () => {
          const fixed = await measureFailureToastButtons(page, '/stock-room')
          expect(fixed.retryHeight).toBeLessThan(44)
          expect(fixed.dismissHeight).toBeLessThan(44)
        })

        await test.step('APP-DESIGN-037: under `density.controls: scaled` a button, a field and a select are `controlH` high with `body` text', async () => {
          // One boot serves -037 to -040 and the scaled halves of -042 and
          // -044 to -046: the office pages run at cozy (48px controls), the
          // kiosk at roomy (56px).
          await startServerWithSchema({
            name: 'back-office-scaled-regression',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: CLIENT_PORTAL_TABLES,
            forms: CLIENT_PORTAL_FORMS,
            design: {
              zones: [
                { pattern: '/kiosk', zone: 'kiosk' },
                { pattern: 'everything else', zone: 'office' },
              ],
              typeScale: { steps: SCALED_TYPE_STEPS },
              density: {
                controls: 'scaled',
                default: 'cozy',
                byZone: { kiosk: 'roomy' },
                steps: SCALED_DENSITY_STEPS,
              },
            },
            pages: [
              { id: '1', name: 'invoices', path: '/', components: CONTROL_SAMPLER },
              { id: '2', name: 'kiosk', path: '/kiosk', components: CONTROL_SAMPLER },
              { id: '3', name: 'invoice', path: '/invoice', components: INVOICE_DATE_FIELDS },
              clientPortalPage('4', '/portal'),
              { id: '5', name: 'dispatch', path: '/dispatch', components: DISPATCH_BOARD },
              { id: '6', name: 'stock-room', path: '/stock-room', components: STOCK_ROOM },
            ],
          })
          await page.goto('/')
          const { button, field, select } = samplerControls(page)
          expect(await sizeOf(button)).toEqual({ height: 48, fontSize: '17px' })
          expect(await sizeOf(field)).toEqual({ height: 48, fontSize: '17px' })
          expect(await sizeOf(select)).toEqual({ height: 48, fontSize: '17px' })
        })

        await test.step('APP-DESIGN-038: a sidebar entry, a tab and a menu item follow the ladder, with `body` text', async () => {
          expect(await sizeOf(samplerControls(page).sidebarEntry)).toEqual({
            height: 48,
            fontSize: '17px',
          })
          const tab = await sizeOf(page.getByRole('tab', { name: 'Invoicing' }))
          expect(tab.height).toBeGreaterThanOrEqual(48)
          expect(tab.fontSize).toBe('17px')
          const item = await sizeOf(await openSamplerMenu(page))
          expect(item.height).toBeGreaterThanOrEqual(44)
          expect(item.fontSize).toBe('17px')
          await page.keyboard.press('Escape')
        })

        await test.step('APP-DESIGN-039: the buttons a confirmation draws are `buttonH` high with `bodySmall` labels', async () => {
          const dialog = await openSamplerConfirmation(page)
          for (const name of ['Archive', 'Keep them']) {
            expect(await sizeOf(dialog.getByRole('button', { name, exact: true }))).toEqual({
              height: 44,
              fontSize: '15px',
            })
          }
          await dialog.getByRole('button', { name: 'Keep them', exact: true }).click()
          await expect(dialog).toBeHidden()
        })

        await test.step("APP-DESIGN-040: a zone's controls are drawn at that zone's step", async () => {
          await page.goto('/kiosk')
          await expect(page.locator('html')).toHaveAttribute('data-density', 'roomy')
          const kiosk = samplerControls(page)
          expect((await sizeOf(kiosk.button)).height).toBe(56)
          expect((await sizeOf(kiosk.field)).height).toBe(56)
        })

        await test.step('APP-DESIGN-042: under scaled controls every button a component draws for itself follows the scale, at the size it is drawn at', async () => {
          await executeQuery(SEED_CUSTOMERS)
          expect(await measurePortalButtons(page, '/portal')).toEqual(SCALED_PORTAL_BUTTONS)
        })

        await test.step("APP-DESIGN-045: under scaled controls a popover trigger takes its button's size, a grip is a small button and the View label is at the secondary step", async () => {
          const { view, ...board } = await measureDispatchBoard(page, '/dispatch')
          expect(board).toEqual({
            filters: { height: 48, fontSize: '17px' },
            columns: { height: 44, fontSize: '15px' },
            grip: { height: 38, width: 38 },
          })
          expect(view.fontSize).toBe('15px')
        })

        await test.step("APP-DESIGN-046: under scaled controls a toast's Retry and dismiss are at least `buttonH`", async () => {
          const scaled = await measureFailureToastButtons(page, '/stock-room')
          expect(scaled.retryHeight).toBeGreaterThanOrEqual(44)
          expect(scaled.dismissHeight).toBeGreaterThanOrEqual(44)
          expect(scaled.dismissWidth).toBeGreaterThanOrEqual(44)
        })

        await test.step('APP-DESIGN-044: under scaled controls a date field stands level with the text field beside it', async () => {
          await page.goto('/invoice')
          expect(await measureInvoiceDateFields(page)).toEqual({
            field: { height: 48, fontSize: '17px' },
            dueDate: { height: 48, fontSize: '17px' },
          })
        })

        await test.step('APP-DESIGN-034: a narrow-screen size on a type-scale step is emitted under a media query and published in the token document', async () => {
          await startServerWithSchema(
            {
              name: 'storefront-narrow-steps-regression',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              design: {
                colors: ACCENT_PALETTE,
                typeScale: {
                  steps: {
                    display: {
                      size: '56px',
                      lineHeight: 1.25,
                      below: { sm: { size: '40px', lineHeight: 1.4 } },
                    },
                    h1: { size: '44px', lineHeight: 1.15 },
                  },
                },
              },
              pages: [
                {
                  ...ACCENT_PAGE,
                  components: [
                    {
                      type: 'text',
                      element: 'h1',
                      props: { className: 'text-display' },
                      content: 'Spring collection',
                    },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
          const heading = page.getByRole('heading', { level: 1, name: 'Spring collection' })

          await page.setViewportSize({ width: 1440, height: 900 })
          await page.goto(ACCENT_PAGE.path)
          await expect(heading).toHaveCSS('font-size', '56px')
          await expect(heading).toHaveCSS('line-height', '70px')

          await page.setViewportSize({ width: 390, height: 844 })
          await page.goto(ACCENT_PAGE.path)
          await expect(heading).toHaveCSS('font-size', '40px')
          await expect(heading).toHaveCSS('line-height', '56px')

          const css = await (await page.request.get('/assets/output.css')).text()
          expect(css).toContain('--text-display: 56px;')
          expect(css).toMatch(/@media[^{]*\{[^}]*--text-display:\s*40px/s)
          expect(css).not.toMatch(/@media[^{]*\{[^}]*--text-h1:/s)

          await createAuthenticatedAdmin({ email: 'brand-admin@example.com' })
          const response = await page.request.get('/api/admin/design-system.json?flat=1')
          expect(response.status()).toBe(200)
          const rows = (await response.json()) as {
            readonly items: readonly { readonly path: string; readonly value: string }[]
          }
          const valueAt = (path: string) => rows.items.find((row) => row.path === path)?.value
          expect(valueAt('typography.display')).toBe('fontSize: 56px; lineHeight: 1.25')
          expect(valueAt('typography.display.below.sm')).toBe('fontSize: 40px; lineHeight: 1.4')
          expect(valueAt('typography.h1.below.sm')).toBeUndefined()
          await page.setViewportSize({ width: 1280, height: 720 })
        })

        await test.step('APP-DESIGN-029: a misspelled default step is refused by path', async () => {
          const configPath = await createTempConfigFile(
            JSON.stringify({
              name: 'intranet-misspelled-density-regression',
              design: { density: { default: 'cosy', steps: INTRANET_DENSITY_STEPS } },
            }),
            'json'
          )
          try {
            const result = await captureCliCommand('validate', [configPath])
            const output = `${result.stdout}\n${result.stderr}`
            expect(result.exitCode).toBe(1)
            expect(output).toContain('cosy')
            expect(output).toContain('["density"]["default"]')
          } finally {
            await cleanupTempConfigFile(configPath)
          }
        })

        await test.step('APP-DESIGN-041: a step below the 24px control floor is refused under scaled controls, accepted under fixed', async () => {
          const tooSmall = {
            ...SCALED_DENSITY_STEPS,
            compact: { ...SCALED_DENSITY_STEPS.compact, controlH: '20px' },
          }
          const scaledPath = await createTempConfigFile(
            JSON.stringify({
              name: 'back-office-under-floor-regression',
              design: { density: { controls: 'scaled', steps: tooSmall } },
            }),
            'json'
          )
          const fixedPath = await createTempConfigFile(
            JSON.stringify({
              name: 'back-office-under-floor-fixed-regression',
              design: { density: { controls: 'fixed', steps: tooSmall } },
            }),
            'json'
          )
          try {
            const refused = await captureCliCommand('validate', [scaledPath])
            const accepted = await captureCliCommand('validate', [fixedPath])
            const output = `${refused.stdout}\n${refused.stderr}`
            expect(refused.exitCode).toBe(1)
            expect(output).toContain('compact')
            expect(output).toContain('controlH')
            expect(output).toContain('24px')
            expect(accepted.exitCode).toBe(0)
            expect(accepted.stdout).toContain('Valid configuration')
          } finally {
            await cleanupTempConfigFile(scaledPath)
            await cleanupTempConfigFile(fixedPath)
          }
        })

        await test.step('APP-DESIGN-043: a `buttonH` below 28px is refused under scaled controls, 28px is accepted', async () => {
          const belowPath = await createTempConfigFile(
            JSON.stringify({
              name: 'field-service-small-buttons-regression',
              design: { density: { controls: 'scaled', steps: withCompactButtonH('26px') } },
            }),
            'json'
          )
          const atFloorPath = await createTempConfigFile(
            JSON.stringify({
              name: 'field-service-small-buttons-at-floor-regression',
              design: { density: { controls: 'scaled', steps: withCompactButtonH('28px') } },
            }),
            'json'
          )
          try {
            const refused = await captureCliCommand('validate', [belowPath])
            const accepted = await captureCliCommand('validate', [atFloorPath])
            const output = `${refused.stdout}\n${refused.stderr}`
            expect(refused.exitCode).toBe(1)
            expect(output).toContain('compact')
            expect(output).toContain('buttonH')
            expect(output).toContain('28px')
            expect(accepted.exitCode).toBe(0)
            expect(accepted.stdout).toContain('Valid configuration')
          } finally {
            await cleanupTempConfigFile(belowPath)
            await cleanupTempConfigFile(atFloorPath)
          }
        })

        await test.step('APP-DESIGN-033: a colour value with a url() or a second declaration after it is refused', async () => {
          const configPath = await createTempConfigFile(
            JSON.stringify({
              name: 'harbour-ops-leaky-colour-regression',
              design: {
                colors: { primary: 'rgb(29 78 216) url(https://tracker.example/pixel.png)' },
                darkColors: { primary: 'oklch(0.7 0.12 250); background: red' },
              },
            }),
            'json'
          )
          try {
            const result = await captureCliCommand('validate', [configPath])
            const output = `${result.stdout}\n${result.stderr}`
            expect(result.exitCode).toBe(1)
            expect(output).toContain('["colors"]["primary"]')
            expect(output).toContain('["darkColors"]["primary"]')
            expect(output).toContain('exactly one colour')
          } finally {
            await cleanupTempConfigFile(configPath)
          }
        })

        await test.step('APP-DESIGN-035: a narrow-screen size below any breakpoint but sm, or not in px or rem, is refused by its path', async () => {
          const configPath = await createTempConfigFile(
            JSON.stringify({
              name: 'storefront-narrow-steps-misdeclared-regression',
              design: {
                typeScale: {
                  steps: {
                    display: { size: '56px', below: { md: { size: '40px' } } },
                    h2: { size: '36px', below: { sm: { size: 'clamp(1.5rem, 6vw, 2.25rem)' } } },
                  },
                },
              },
            }),
            'json'
          )
          try {
            const result = await captureCliCommand('validate', [configPath])
            const output = `${result.stdout}\n${result.stderr}`
            expect(result.exitCode).toBe(1)
            expect(output).toContain("Unknown property 'md'")
            expect(output).toContain('steps.display.below')
            expect(output).toContain('["h2"]["below"]["sm"]["size"]')
          } finally {
            await cleanupTempConfigFile(configPath)
          }
        })
      }

      // ── Story: APP-DESIGN-BADGE-REGRESSION ──
      {
        await test.step('APP-DESIGN-BADGE-REGRESSION: an app picks the outline-and-dot badge and every surface draws it — APP-DESIGN-031: no badge form keeps the filled grid chip', async () => {
          await startServerWithSchema(badgeFormApp(), { freshDatabase: true })
          await executeQuery(REQUEST_ROWS)
          await openRequests(page)
          const [grid] = badgesOf(page, 'Remote work')
          expect((await badgeShape(grid!)).dot).toBeNull()
        })

        await startServerWithSchema(badgeFormApp('outline-dot'))
        await openRequests(page)

        await test.step('APP-DESIGN-030: every surface draws Approved as an outline with a green dot', async () => {
          for (const badge of badgesOf(page, 'Remote work')) {
            expect((await badgeShape(badge)).dot).toBe('rgb(22, 163, 74)')
          }
        })

        await test.step('APP-DESIGN-032: Pending stays a neutral outline with no dot', async () => {
          for (const badge of badgesOf(page, 'Parental leave')) {
            expect((await badgeShape(badge)).dot).toBeNull()
          }
        })
      }

      await test.step("APP-DESIGN-060: with no design every `text-*` step draws shadcn/ui's default size and leading", async () => {
        const ladder = [
          ['2xs', 10, 14],
          ['xs', 12, 16],
          ['sm', 14, 20],
          ['base', 16, 24],
          ['md', 17, 24],
          ['lg', 18, 28],
          ['xl', 20, 28],
          ['2xl', 24, 32],
          ['3xl', 30, 36],
          ['4xl', 36, 40],
          ['5xl', 48, 48],
          ['6xl', 60, 60],
        ] as const
        await startServerWithSchema(
          {
            name: 'atelier-brun-catalogue-regression',
            pages: [
              {
                id: '1',
                name: 'catalogue',
                path: '/',
                components: ladder.map(([step]) => ({
                  type: 'text' as const,
                  element: 'p' as const,
                  props: { className: `text-${step}`, 'data-testid': `step-${step}` },
                  content: `Step ${step}`,
                })),
              },
            ],
          },
          // A bare app with no tables: the badge steps above populated
          // `requests`, and starting an app never drops a populated table.
          { freshDatabase: true }
        )
        await page.goto('/')
        await expect(page.getByTestId('step-6xl')).toBeVisible()
        const drawn = await Promise.all(
          ladder.map(async ([step]) => ({
            step,
            ...(await page.getByTestId(`step-${step}`).evaluate((element) => {
              const style = getComputedStyle(element)
              return { fontSize: style.fontSize, lineHeight: style.lineHeight }
            })),
          }))
        )
        expect(drawn).toEqual(
          ladder.map(([step, size, leading]) => ({
            step,
            fontSize: `${size}px`,
            lineHeight: `${leading}px`,
          }))
        )
      })
    }
  )

  test(
    'APP-DESIGN-030: design.badgeForm outline-dot draws every coloured option badge as an outline with a dot in the option colour, on every surface',
    { tag: ['@spec', '@domain:design'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: an app choosing the outline-and-dot form, with an approved request
      await startServerWithSchema(badgeFormApp('outline-dot'))
      await executeQuery(REQUEST_ROWS)

      // WHEN: the reader opens the requests page — a grid, a list and a board
      await openRequests(page)

      // THEN: on each surface the Approved badge has no fill, an edge, and a
      // dot painted in the option colour (#16A34A)
      for (const badge of badgesOf(page, 'Remote work')) {
        await expect(badge).toHaveText('Approved')
        expect(await badgeShape(badge)).toEqual({
          fill: 'rgba(0, 0, 0, 0)',
          edge: '1px',
          dot: 'rgb(22, 163, 74)',
        })
      }
    }
  )

  test(
    'APP-DESIGN-031: with no badgeForm the grid keeps painting a coloured option as a filled chip without a dot',
    { tag: ['@spec', '@domain:design'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the same app, declaring no badge form (control)
      await startServerWithSchema(badgeFormApp())
      await executeQuery(REQUEST_ROWS)

      // WHEN: the reader opens the requests page
      await openRequests(page)

      // THEN: the grid's Approved chip is filled and carries no dot
      const [grid] = badgesOf(page, 'Remote work')
      const shape = await badgeShape(grid!)
      expect(shape.fill).not.toBe('rgba(0, 0, 0, 0)')
      expect(shape.dot).toBeNull()
    }
  )

  test(
    'APP-DESIGN-032: under outline-dot an option with no colour draws a neutral outline and no dot',
    { tag: ['@spec', '@domain:design'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the outline-and-dot app, with a pending request (Pending has no colour)
      await startServerWithSchema(badgeFormApp('outline-dot'))
      await executeQuery(REQUEST_ROWS)

      // WHEN: the reader opens the requests page
      await openRequests(page)

      // THEN: on each surface Pending has no fill and no dot — the form never
      // invents a hue the author did not declare
      for (const badge of badgesOf(page, 'Parental leave')) {
        await expect(badge).toHaveText('Pending')
        const shape = await badgeShape(badge)
        expect(shape.fill).toBe('rgba(0, 0, 0, 0)')
        expect(shape.dot).toBeNull()
      }
    }
  )

  test(
    'APP-DESIGN-033: should REFUSE a colour value carrying anything after the colour, in the palette and the dark palette',
    { tag: ['@spec', '@domain:design'] },
    async () => {
      // GIVEN: a palette whose primary starts as a colour and ends in a url(),
      // and a dark palette whose primary smuggles a second declaration — both
      // would reach the stylesheet every page loads
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'harbour-ops-leaky-colour',
          design: {
            colors: { primary: 'rgb(29 78 216) url(https://tracker.example/pixel.png)' },
            darkColors: { primary: 'oklch(0.7 0.12 250); background: red' },
          },
        }),
        'json'
      )
      // AND: the same app with each value written as one colour (control)
      const cleanPath = await createTempConfigFile(
        JSON.stringify({
          name: 'harbour-ops-clean-colour',
          design: {
            colors: { primary: 'rgb(29 78 216)' },
            darkColors: { primary: 'oklch(0.7 0.12 250)' },
          },
        }),
        'json'
      )

      try {
        // WHEN: both configs are validated
        const refused = await captureCliCommand('validate', [configPath])
        const accepted = await captureCliCommand('validate', [cleanPath])

        // THEN: the leaky config is refused, naming the key and saying a colour
        // value is exactly one colour with nothing after it
        const output = `${refused.stdout}\n${refused.stderr}`
        expect(refused.exitCode).toBe(1)
        expect(output).toContain('["colors"]["primary"]')
        expect(output).toContain('["darkColors"]["primary"]')
        expect(output).toContain('exactly one colour')
        expect(refused.stdout).not.toContain('Valid configuration')

        // AND: the same colours written alone are accepted
        expect(accepted.exitCode).toBe(0)
        expect(accepted.stdout).toContain('Valid configuration')
      } finally {
        await cleanupTempConfigFile(configPath)
        await cleanupTempConfigFile(cleanPath)
      }
    }
  )

  // ==========================================================================
  // A narrow-screen size per rung (`-034`, `-035`, GitHub #663): a step's
  // `below: { sm: { size, lineHeight } }` is emitted as a media query on the
  // step's own variables and carried into the token document; any other
  // breakpoint key or unit is refused by its path.
  // ==========================================================================

  test(
    'APP-DESIGN-034: a type-scale step declaring a narrow-screen size emits it under a media query and carries it into the token document',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: an app whose display rung is 56px, shrinking to 40px with a 56px
      // leading below the sm breakpoint, and whose h1 rung declares no such size
      await startServerWithSchema({
        name: 'type-scale-narrow-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        design: {
          colors: ACCENT_PALETTE,
          typeScale: {
            steps: {
              display: {
                size: '56px',
                lineHeight: 1.25,
                below: { sm: { size: '40px', lineHeight: 1.4 } },
              },
              h1: { size: '44px', lineHeight: 1.15 },
            },
          },
        },
        pages: [
          {
            ...ACCENT_PAGE,
            components: [
              {
                type: 'text',
                element: 'h1',
                props: { className: 'text-display' },
                content: 'Spring collection',
              },
            ],
          },
        ],
      })

      // WHEN: the page is read on a desktop
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto(ACCENT_PAGE.path)
      const heading = page.getByRole('heading', { level: 1, name: 'Spring collection' })

      // THEN: the display rung keeps its declared size
      await expect(heading).toHaveCSS('font-size', '56px')
      await expect(heading).toHaveCSS('line-height', '70px')

      // WHEN: the same page is read on a 390px phone
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto(ACCENT_PAGE.path)

      // THEN: the rung takes its narrow-screen size and leading
      await expect(heading).toHaveCSS('font-size', '40px')
      await expect(heading).toHaveCSS('line-height', '56px')

      // AND: the stylesheet carries the override as a media query on the
      // step's own variable, and the h1 rung, which declared none, has none
      const css = await (await page.request.get('/assets/output.css')).text()
      expect(css).toContain('--text-display: 56px;')
      expect(css).toMatch(/@media[^{]*\{[^}]*--text-display:\s*40px/s)
      expect(css).not.toMatch(/@media[^{]*\{[^}]*--text-h1:/s)

      // WHEN: an administrator reads the token document as rows
      await createAuthenticatedAdmin({ email: 'brand-admin@example.com' })
      const response = await page.request.get('/api/admin/design-system.json?flat=1')
      expect(response.status()).toBe(200)
      const rows = (await response.json()) as {
        readonly items: readonly { readonly path: string; readonly value: string }[]
      }

      // THEN: the narrow-screen size is its own row under the display rung,
      // spelled like the rung's own composite, beside the wide one
      const valueAt = (path: string) => rows.items.find((row) => row.path === path)?.value
      expect(valueAt('typography.display')).toBe('fontSize: 56px; lineHeight: 1.25')
      expect(valueAt('typography.display.below.sm')).toBe('fontSize: 40px; lineHeight: 1.4')

      // AND: the h1 rung, which declared no narrow size, publishes none
      expect(valueAt('typography.h1.below.sm')).toBeUndefined()
    }
  )

  test(
    'APP-DESIGN-035: should REFUSE a narrow-screen size below any breakpoint but sm, or in a unit other than px or rem, naming its path',
    { tag: ['@spec', '@domain:design'] },
    async () => {
      // GIVEN: an app whose display rung shrinks below an `md` breakpoint, and
      // whose h2 rung declares a fluid clamp() as its narrow-screen size
      const configPath = await createTempConfigFile(
        JSON.stringify({
          name: 'storefront-narrow-steps-misdeclared',
          design: {
            typeScale: {
              steps: {
                display: { size: '56px', below: { md: { size: '40px' } } },
                h2: { size: '36px', below: { sm: { size: 'clamp(1.5rem, 6vw, 2.25rem)' } } },
              },
            },
          },
        }),
        'json'
      )
      // AND: the same rungs declared with an sm size in px and in rem (control)
      const cleanPath = await createTempConfigFile(
        JSON.stringify({
          name: 'storefront-narrow-steps',
          design: {
            typeScale: {
              steps: {
                display: { size: '56px', below: { sm: { size: '40px', lineHeight: 1.4 } } },
                h2: { size: '36px', below: { sm: { size: '1.75rem' } } },
              },
            },
          },
        }),
        'json'
      )

      try {
        // WHEN: both configs are validated
        const refused = await captureCliCommand('validate', [configPath])
        const accepted = await captureCliCommand('validate', [cleanPath])

        // THEN: the misdeclared config is refused, naming the md key at the
        // display rung's below, and the clamp() size at the h2 rung's sm size
        const output = `${refused.stdout}\n${refused.stderr}`
        expect(refused.exitCode).toBe(1)
        expect(output).toContain("Unknown property 'md'")
        expect(output).toContain('steps.display.below')
        expect(output).toContain('["h2"]["below"]["sm"]["size"]')
        expect(output).toContain('followed by `px` or `rem`')
        expect(refused.stdout).not.toContain('Valid configuration')

        // AND: the sm sizes in px and rem are accepted
        expect(accepted.exitCode).toBe(0)
        expect(accepted.stdout).toContain('Valid configuration')
      } finally {
        await cleanupTempConfigFile(configPath)
        await cleanupTempConfigFile(cleanPath)
      }
    }
  )

  // ==========================================================================
  // A LADDER THAT SIZES THE CONTROLS — `design.density.controls`
  //
  // `controls: scaled` makes the controls read the ladder's `controlH` and
  // `buttonH`. It is the opt-in; `fixed`, the default, must leave every control
  // exactly where it is, which `-036` pins on an app that declares a ladder AND
  // a type scale whose numbers would move them.
  // ==========================================================================

  test(
    'APP-DESIGN-036: should keep buttons, fields and selects at their built-in size when the app does not ask for scaled controls, even under a declared ladder and type scale',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an intranet declaring a ladder at its cozy step (a 40px field
      // height) and a 17px body step, and NOT asking the ladder to size controls
      await startServerWithSchema(
        controlSamplerApp('intranet-fixed-controls', {
          typeScale: { steps: SCALED_TYPE_STEPS },
          density: { default: 'cozy', steps: INTRANET_DENSITY_STEPS },
        })
      )

      // WHEN: the page is opened
      await page.goto('/')
      const { button, field, select } = samplerControls(page)

      // THEN: each control keeps the size the engine has always drawn it at:
      // 32px high with a 14px label, not the ladder's 40px nor the 17px body
      expect(await sizeOf(button)).toEqual({ height: 32, fontSize: '14px' })
      expect(await sizeOf(field)).toEqual({ height: 32, fontSize: '14px' })
      expect(await sizeOf(select)).toEqual({ height: 32, fontSize: '14px' })

      // AND: the ladder itself still reached the page, so the sizes above are
      // a decision and not a ladder that went nowhere
      await expect(page.locator('html')).toHaveAttribute('data-density', 'cozy')
      expect(
        await page.evaluate(() =>
          getComputedStyle(document.documentElement).getPropertyValue('--sv-density-control-h')
        )
      ).toBe('40px')
    }
  )

  test(
    'APP-DESIGN-037: should draw a button, a text field and a select exactly `controlH` high, with their text at the `body` step, under `density.controls: scaled`',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a back office asking its ladder to size the controls, running at
      // the cozy step (48px controls) with a 17px body step
      await startServerWithSchema(
        controlSamplerApp('back-office-scaled-fields', {
          typeScale: { steps: SCALED_TYPE_STEPS },
          density: { controls: 'scaled', default: 'cozy', steps: SCALED_DENSITY_STEPS },
        })
      )

      // WHEN: the page is opened
      await page.goto('/')
      const { button, field, select } = samplerControls(page)

      // THEN: the button, the field and the select trigger are each 48px high,
      // and each draws its text at the 17px body step
      expect(await sizeOf(button)).toEqual({ height: 48, fontSize: '17px' })
      expect(await sizeOf(field)).toEqual({ height: 48, fontSize: '17px' })
      expect(await sizeOf(select)).toEqual({ height: 48, fontSize: '17px' })
    }
  )

  test(
    'APP-DESIGN-038: should draw a sidebar entry `controlH` high, a tab at least `controlH` and a menu item at least `buttonH`, each with its text at the `body` step, under `density.controls: scaled`',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the same scaled back office (48px controls, 44px small controls)
      await startServerWithSchema(
        controlSamplerApp('back-office-scaled-navigation', {
          typeScale: { steps: SCALED_TYPE_STEPS },
          density: { controls: 'scaled', default: 'cozy', steps: SCALED_DENSITY_STEPS },
        })
      )

      // WHEN: the page is opened
      await page.goto('/')

      // THEN: a sidebar entry is exactly 48px high, its label at 17px
      expect(await sizeOf(samplerControls(page).sidebarEntry)).toEqual({
        height: 48,
        fontSize: '17px',
      })

      // AND: a tab is at least 48px high, its label at 17px
      const tab = await sizeOf(page.getByRole('tab', { name: 'Invoicing' }))
      expect(tab.height).toBeGreaterThanOrEqual(48)
      expect(tab.fontSize).toBe('17px')

      // WHEN: the menu is opened
      const item = await sizeOf(await openSamplerMenu(page))

      // THEN: a menu item is at least 44px high, its label at 17px
      expect(item.height).toBeGreaterThanOrEqual(44)
      expect(item.fontSize).toBe('17px')
    }
  )

  test(
    'APP-DESIGN-039: should draw the buttons a confirmation dialog draws inside itself `buttonH` high, with their labels at the `bodySmall` step, under `density.controls: scaled`',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the scaled back office, whose "Archive the quarter" button asks
      // before it acts
      await startServerWithSchema(
        controlSamplerApp('back-office-scaled-confirmation', {
          typeScale: { steps: SCALED_TYPE_STEPS },
          density: { controls: 'scaled', default: 'cozy', steps: SCALED_DENSITY_STEPS },
        })
      )
      await page.goto('/')

      // WHEN: the operator presses it and the confirmation opens
      const dialog = await openSamplerConfirmation(page)

      // THEN: its two buttons, drawn by the dialog and not by the page, are
      // small buttons: 44px high, their labels at the 15px secondary step
      for (const name of ['Archive', 'Keep them']) {
        expect(await sizeOf(dialog.getByRole('button', { name, exact: true }))).toEqual({
          height: 44,
          fontSize: '15px',
        })
      }

      // AND: closing it unconfirmed sends nothing
      await dialog.getByRole('button', { name: 'Keep them', exact: true }).click()
      await expect(dialog).toBeHidden()
    }
  )

  test(
    "APP-DESIGN-040: should draw a zone's controls at that zone's density step under `density.controls: scaled`",
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a back office whose counter kiosk runs at the roomy step (56px
      // controls) while every other page runs at cozy (48px)
      await startServerWithSchema({
        name: 'back-office-scaled-kiosk',
        design: {
          zones: [
            { pattern: '/kiosk', zone: 'kiosk' },
            { pattern: 'everything else', zone: 'office' },
          ],
          density: {
            controls: 'scaled',
            default: 'cozy',
            byZone: { kiosk: 'roomy' },
            steps: SCALED_DENSITY_STEPS,
          },
        },
        pages: [
          { id: '1', name: 'invoices', path: '/', components: CONTROL_SAMPLER },
          { id: '2', name: 'kiosk', path: '/kiosk', components: CONTROL_SAMPLER },
        ],
      })

      // WHEN: the kiosk page is opened
      await page.goto('/kiosk')

      // THEN: it runs at roomy, and its button and field are 56px high
      await expect(page.locator('html')).toHaveAttribute('data-density', 'roomy')
      const kiosk = samplerControls(page)
      expect((await sizeOf(kiosk.button)).height).toBe(56)
      expect((await sizeOf(kiosk.field)).height).toBe(56)

      // WHEN: an ordinary page is opened
      await page.goto('/')

      // THEN: the same controls are 48px high there, at cozy
      await expect(page.locator('html')).toHaveAttribute('data-density', 'cozy')
      const office = samplerControls(page)
      expect((await sizeOf(office.button)).height).toBe(48)
      expect((await sizeOf(office.field)).height).toBe(48)
    }
  )

  test(
    'APP-DESIGN-041: should REFUSE a step below the 24px control floor when the ladder sizes controls, naming its path, and accept the same ladder when controls are fixed',
    { tag: ['@spec', '@domain:design'] },
    async () => {
      // GIVEN: a ladder whose compact field height is 20px, below the
      // 24px floor, in an app asking the ladder to size its controls
      const tooSmall = {
        ...SCALED_DENSITY_STEPS,
        compact: { ...SCALED_DENSITY_STEPS.compact, controlH: '20px' },
      }
      const scaledPath = await createTempConfigFile(
        JSON.stringify({
          name: 'back-office-under-floor',
          design: { density: { controls: 'scaled', steps: tooSmall } },
        }),
        'json'
      )
      // AND: the very same ladder in an app keeping its controls fixed (control)
      const fixedPath = await createTempConfigFile(
        JSON.stringify({
          name: 'back-office-under-floor-fixed',
          design: { density: { controls: 'fixed', steps: tooSmall } },
        }),
        'json'
      )

      try {
        // WHEN: both configs are validated
        const refused = await captureCliCommand('validate', [scaledPath])
        const accepted = await captureCliCommand('validate', [fixedPath])

        // THEN: the scaled one is refused, naming the step, the member and the floor
        const output = `${refused.stdout}\n${refused.stderr}`
        expect(refused.exitCode).toBe(1)
        expect(output).toContain('compact')
        expect(output).toContain('controlH')
        expect(output).toContain('24px')
        expect(refused.stdout).not.toContain('Valid configuration')

        // AND: the fixed one validates, because those numbers reach no control
        expect(accepted.exitCode).toBe(0)
        expect(accepted.stdout).toContain('Valid configuration')
      } finally {
        await cleanupTempConfigFile(scaledPath)
        await cleanupTempConfigFile(fixedPath)
      }
    }
  )

  // ==========================================================================
  // EVERY BUTTON, WHEREVER IT IS DRAWN (`-042` … `-044`, DEC-1310 amendment)
  //
  // `-037` and `-039` pin a page button and a confirmation's buttons. The
  // buttons other components draw for themselves (a form's submit, a
  // multi-step form's Next, a sign-in button, a dialog's confirm, a list's
  // Load more) are drawn with the same recipe and must follow the same scale:
  // a console whose page buttons are 48px and whose form submits are 32px is
  // the half-reaching option the amendment refuses. The size each is DRAWN at
  // decides its family: the four default-size buttons take `controlH`, the
  // small Load more takes `buttonH`.
  // ==========================================================================

  test(
    'APP-DESIGN-042: should draw the buttons a form, a sign-in form, a dialog and a list draw for themselves at the scale under `density.controls: scaled`, and at their built-in size when controls are fixed',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a client portal whose one page draws a callback form posting to
      // an endpoint, a two-step onboarding form, a sign-in form, a dialog with
      // a confirm button and a customer list loading two at a time

      // WHEN: the portal keeps its controls fixed (the control)
      await startServerWithSchema(clientPortalApp('client-portal-fixed-buttons', 'fixed'))
      await executeQuery(SEED_CUSTOMERS)

      // THEN: every one of those buttons keeps the size the engine has always
      // drawn it at: 32px with a 14px label, the small Load more 28px with its
      // 12.8px label, whatever the ladder says
      expect(await measurePortalButtons(page, '/')).toEqual(BUILT_IN_PORTAL_BUTTONS)

      // WHEN: the same portal asks its ladder to size the controls, at cozy
      // (48px ordinary controls, 44px small ones)
      await startServerWithSchema(clientPortalApp('client-portal-scaled-buttons', 'scaled'), {
        freshDatabase: true,
      })
      await executeQuery(SEED_CUSTOMERS)

      // THEN: the submit, the Next, the sign-in button and the dialog's confirm
      // are 48px with their labels at the 17px body step, and the small Load
      // more is 44px with its label at the 15px secondary step
      expect(await measurePortalButtons(page, '/')).toEqual(SCALED_PORTAL_BUTTONS)
    }
  )

  test(
    'APP-DESIGN-043: should REFUSE a `buttonH` below 28px when the ladder sizes controls, naming its path, because the extra-small button is six sevenths of it, and accept 28px',
    { tag: ['@spec', '@domain:design'] },
    async () => {
      // GIVEN: a ladder whose compact small-button height is 26px: above the
      // 24px control floor, yet its extra-small button would be drawn at
      // 26 × 6/7 ≈ 22.3px, under the 24px minimum target
      const below = {
        ...SCALED_DENSITY_STEPS,
        compact: { ...SCALED_DENSITY_STEPS.compact, buttonH: '26px' },
      }
      // AND: the same ladder at 28px, whose extra-small button is exactly 24px (control)
      const atFloor = {
        ...SCALED_DENSITY_STEPS,
        compact: { ...SCALED_DENSITY_STEPS.compact, buttonH: '28px' },
      }
      const belowPath = await createTempConfigFile(
        JSON.stringify({
          name: 'field-service-small-buttons',
          design: { density: { controls: 'scaled', steps: below } },
        }),
        'json'
      )
      const atFloorPath = await createTempConfigFile(
        JSON.stringify({
          name: 'field-service-small-buttons-at-floor',
          design: { density: { controls: 'scaled', steps: atFloor } },
        }),
        'json'
      )

      try {
        // WHEN: both configs are validated
        const refused = await captureCliCommand('validate', [belowPath])
        const accepted = await captureCliCommand('validate', [atFloorPath])

        // THEN: the 26px one is refused, naming the step, the member and the 28px floor
        const output = `${refused.stdout}\n${refused.stderr}`
        expect(refused.exitCode).toBe(1)
        expect(output).toContain('compact')
        expect(output).toContain('buttonH')
        expect(output).toContain('28px')
        expect(refused.stdout).not.toContain('Valid configuration')

        // AND: the 28px one validates
        expect(accepted.exitCode).toBe(0)
        expect(accepted.stdout).toContain('Valid configuration')
      } finally {
        await cleanupTempConfigFile(belowPath)
        await cleanupTempConfigFile(atFloorPath)
      }
    }
  )

  test(
    'APP-DESIGN-044: should draw a date field `controlH` high with its text at the `body` step under `density.controls: scaled`, like the text field beside it, and at its built-in size when controls are fixed',
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an invoice page drawing a text field and a due-date field
      const measure = async () => {
        await page.goto('/')
        return measureInvoiceDateFields(page)
      }

      // WHEN: the page keeps its controls fixed (the control)
      await startServerWithSchema(invoiceDateApp('invoicing-fixed-date', 'fixed'))

      // THEN: the date trigger keeps its built-in 36px, beside the 32px field
      expect(await measure()).toEqual({
        field: { height: 32, fontSize: '14px' },
        dueDate: { height: 36, fontSize: '16px' },
      })

      // WHEN: the page asks its ladder to size the controls, at cozy (48px)
      await startServerWithSchema(invoiceDateApp('invoicing-scaled-date', 'scaled'))

      // THEN: the date trigger is 48px like the text field beside it, not the
      // 54px a nine-step recipe measured in eighths of `controlH` would draw,
      // and its text is at the 17px body step
      expect(await measure()).toEqual({
        field: { height: 48, fontSize: '17px' },
        dueDate: { height: 48, fontSize: '17px' },
      })
    }
  )

  // ==========================================================================
  // APP-DESIGN-045, -046: the controls that draw a button recipe under their
  // own anatomy slot, and the buttons a toast carries. A popover's trigger is
  // the button the author declared, so it scales at that button's size; a run
  // sheet's grip is drawn with the extra-small recipe, so it measures in
  // sevenths of `buttonH` like every small button. The grid's View trigger is a
  // toolbar control, 32px under fixed; its scaled height is APP-DESIGN-061's
  // (design-key-control-reach.spec.ts). A toast's
  // buttons are drawn with no recipe at all: under scaled they are given a
  // minimum hit area of `buttonH`, nothing more.
  // ==========================================================================

  test(
    "APP-DESIGN-045: should draw a popover trigger at the size of the button it was declared with, and a reorderable grip as a small button, under `density.controls: scaled`, and them and a grid's View trigger at their built-in size when controls are fixed",
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a dispatch board drawing a Filters popover opened by a default
      // button, a Columns popover opened by a small one, a reorderable run
      // sheet, and the customer grid with its options in a toolbar View menu

      // WHEN: the board keeps its controls fixed (the control)
      await startServerWithSchema(dispatchBoardApp('dispatch-fixed-triggers', 'fixed'))
      await executeQuery(SEED_CUSTOMERS)

      // THEN: each keeps its built-in size, unscaled: the
      // default trigger 32px with a 14px label, the small one 28px at 12.8px,
      // the View trigger 32px at 12.8px (shadcn's DataTableViewOptions, a
      // `sm` button lifted to the toolbar's `h-8`) and the grip a 24px square
      expect(await measureDispatchBoard(page)).toEqual({
        filters: { height: 32, fontSize: '14px' },
        columns: { height: 28, fontSize: '12.8px' },
        view: { height: 32, fontSize: '12.8px' },
        grip: { height: 24, width: 24 },
      })

      // WHEN: the same board asks its ladder to size the controls, at cozy
      // (48px ordinary controls, 44px small ones)
      await startServerWithSchema(dispatchBoardApp('dispatch-scaled-triggers', 'scaled'), {
        freshDatabase: true,
      })
      await executeQuery(SEED_CUSTOMERS)

      // THEN: the Filters trigger is 48px at the 17px body step like any
      // default button, the Columns trigger 44px at the 15px secondary step
      // like any small one, the grip, six steps of a seventh of 44px, is 38px,
      // and the View label is at the secondary step. The View trigger's scaled
      // height is a toolbar control's, measured beside a search box in
      // design-key-control-reach.spec.ts
      const { view, ...board } = await measureDispatchBoard(page)
      expect(board).toEqual({
        filters: { height: 48, fontSize: '17px' },
        columns: { height: 44, fontSize: '15px' },
        grip: { height: 38, width: 38 },
      })
      expect(view.fontSize).toBe('15px')
    }
  )

  test(
    "APP-DESIGN-046: should give a toast's Retry and its dismiss control a hit area at least `buttonH` high, the dismiss at least `buttonH` wide, under `density.controls: scaled`, and leave them as drawn when controls are fixed",
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a stock room whose Pause button posts to a sync endpoint that
      // fails, so its failure toast stays on screen offering Retry and a
      // control to dismiss it

      // WHEN: the page keeps its controls fixed (the control)
      await startServerWithSchema(stockRoomApp('stock-room-fixed-toast', 'fixed'))
      const fixed = await measureFailureToastButtons(page)

      // THEN: both buttons are drawn smaller than the 44px small-button height,
      // so a reading at or above it can only come from the ladder
      expect(fixed.retryHeight).toBeLessThan(44)
      expect(fixed.dismissHeight).toBeLessThan(44)

      // WHEN: the same page asks its ladder to size the controls, at cozy
      // (44px small buttons)
      await startServerWithSchema(stockRoomApp('stock-room-scaled-toast', 'scaled'))
      const scaled = await measureFailureToastButtons(page)

      // THEN: the Retry is at least 44px high, and the dismiss control is at
      // least a 44px square, so a reader can hit either without aiming
      expect(scaled.retryHeight).toBeGreaterThanOrEqual(44)
      expect(scaled.dismissHeight).toBeGreaterThanOrEqual(44)
      expect(scaled.dismissWidth).toBeGreaterThanOrEqual(44)
    }
  )

  // ==========================================================================
  // The engine's own text ladder (-060)
  //
  // An app that declares no `design.typeScale` draws every `text-*` utility at
  // the engine's built-in ladder. The steps Tailwind names take Tailwind's
  // default sizes and leadings, the ones shadcn/ui's blocks are drawn against.
  // The two steps only Sovrium has keep their place on the ladder: `text-2xs`
  // stays 10px, below `text-xs`, and `text-md` sits between `text-base` and
  // `text-lg`, at 17px.
  // ==========================================================================

  test(
    "APP-DESIGN-060: should draw every `text-*` step at shadcn/ui's default size and leading when the app declares no design, so `text-sm` reads 14px and `text-2xl` 24px at the browser's 16px root",
    { tag: ['@spec', '@domain:design'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a shop's catalogue page declaring no design, one line of copy per
      // text step, from the smallest to the largest
      const ladder = [
        ['2xs', 'Batch 2026-11', 10, 14],
        ['xs', 'Updated two hours ago', 12, 16],
        ['sm', 'Ceramic pour-over, 600 ml', 14, 20],
        ['base', 'Hand-thrown in Limoges from local clay.', 16, 24],
        ['md', 'Ships in two working days', 17, 24],
        ['lg', 'Pour-over set', 18, 28],
        ['xl', 'Kitchen', 20, 28],
        ['2xl', 'Catalogue', 24, 32],
        ['3xl', '48 products', 30, 36],
        ['4xl', 'Winter collection', 36, 40],
        ['5xl', 'Made by hand', 48, 48],
        ['6xl', 'Atelier Brun', 60, 60],
      ] as const
      await startServerWithSchema({
        name: 'atelier-brun-catalogue',
        pages: [
          {
            id: '1',
            name: 'catalogue',
            path: '/',
            components: ladder.map(([step, copy]) => ({
              type: 'text' as const,
              element: 'p' as const,
              props: { className: `text-${step}`, 'data-testid': `step-${step}` },
              content: copy,
            })),
          },
        ],
      })

      // WHEN: the page is opened at the browser's default text size
      await page.goto('/')
      await expect(page.getByTestId('step-6xl')).toBeVisible()

      // THEN: the root is the browser's 16px, so every reading below is the
      // step's rem value at that root (the control)
      expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontSize)).toBe(
        '16px'
      )

      // AND: every step draws Tailwind's default size and leading, read off
      // the rendered line rather than off a variable
      const drawn = await Promise.all(
        ladder.map(async ([step]) => {
          const line = page.getByTestId(`step-${step}`)
          const { fontSize, lineHeight } = await line.evaluate((element) => {
            const style = getComputedStyle(element)
            return { fontSize: style.fontSize, lineHeight: style.lineHeight }
          })
          return { step, fontSize, lineHeight }
        })
      )
      expect(drawn).toEqual(
        ladder.map(([step, , size, leading]) => ({
          step,
          fontSize: `${size}px`,
          lineHeight: `${leading}px`,
        }))
      )
    }
  )
})
