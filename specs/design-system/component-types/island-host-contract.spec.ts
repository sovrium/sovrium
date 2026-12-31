/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, emptyAppTables, freshOnFirstBoot } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { ServerFixtures } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the island host contract
 *
 * Source story: docs/user-stories/as-developer/design-system/component-types/island-host-contract.md
 *   → US-DESIGN-SYSTEM-COMPONENT-TYPES-ISLAND-HOST-CONTRACT
 * Source: src/presentation/render/elements/component-renderer.tsx (`addComponentTypeAttribute`)
 *         src/presentation/render/registry/island-*.tsx and the other host renderers
 *
 * Two promises every rendered component already keeps when a generic renderer
 * draws it — and that an island host breaks whenever its renderer writes its
 * own `<div>` and forgets to forward the element props it was handed:
 *
 *   1. It names its TYPE: `data-component-type="<type>"`. The renderer stamps
 *      that on the element props of every node; a structure report, the
 *      console-capture harness and every template spec find components by it.
 *   2. It keeps its author's CLASS: `props.className` lands on the element the
 *      author sees as the component.
 *
 * The families are pinned in two groups:
 *
 * - STAMP (001–027 below): the island hosts whose type is checked here. `filter-bar` and the
 *   table-bound `list` are pinned in their own files (`data/filter-bar.spec.ts`,
 *   `data-binding/table-bound-list.spec.ts`). The grid and the Gantt keep the names `data-table`
 *   and `data-timeline` on purpose.
 * - CLASS (028–034 below): the data island hosts — table, calendar, gallery, chart, kpi, timeline,
 *   ai-chat. `kanban` is pinned in `data-kanban.spec.ts` and `list` in `table-bound-list.spec.ts`.
 *   `dialog`, `alert-dialog` and `drawer` are left out: their class belongs to the popup, which is
 *   not in the page until it opens.
 *
 * ASSERTION SHAPE: each stamp test waits for its island to mount, then counts
 * `[data-component-type="<type>"]` on the page. Exactly one is the contract —
 * zero is an unnamed component, and two would mean a wrapper and the host both claim
 * the type. Waiting for the mount first makes the count a statement about the
 * hydrated page, which is what every consumer reads.
 */

type Fixtures = { readonly page: Page } & Pick<ServerFixtures, 'startServerWithSchema'>

const CONTACTS_TABLE = {
  id: 1,
  name: 'contacts',
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
  fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
} as const

/** Boot one page holding the components under test. */
const bootPage = async (
  startServerWithSchema: Fixtures['startServerWithSchema'],
  path: string,
  components: readonly unknown[],
  tables: readonly unknown[] = []
) =>
  startServerWithSchema({
    name: 'island-host-contract',
    tables,
    pages: [
      {
        name: path.slice(1),
        path,
        meta: { lang: 'en-US', title: 'Island host', description: 'Island host contract' },
        components,
      },
    ],
  } as never)

/** The hosts whose island mounts on a page that holds nothing else. */
const MOUNTING_ISLANDS: ReadonlySet<string> = new Set([
  'rich-text-editor',
  'code-editor',
  'date-range-picker',
  'record-picker',
  'number-input',
  'slider',
  'checkbox',
  'switch',
  'radio-group',
  'date-picker',
  'select',
  'accordion',
  'dialog',
  'alert-dialog',
  'sheet',
  'popover',
  'tooltip',
  'context-menu',
  'hover-card',
  'file-upload',
  'search-input',
  'resizable',
])

/**
 * The stamp criterion, as one body the @spec tests and the rollup share.
 * `expect`-prefixed so the zero-assertion check reads it as an assertion.
 */
const expectIslandNamesItsType = async (
  page: Page,
  path: string,
  islandKey: string,
  type: string
) => {
  await page.goto(path)
  const host = page.locator(`[data-island="${islandKey}"]`)
  await expect(host).toHaveCount(1)
  // Wait for the mount only where one will happen; the stamp belongs on the host in the served HTML
  // either way.
  if (MOUNTING_ISLANDS.has(islandKey))
    await waitForIslandReady(page, `[data-island="${islandKey}"]`)
  await expect(page.locator(`[data-component-type="${type}"]`)).toHaveCount(1)
}

/** The class criterion: the author's class is on the element found by `host`. */
const expectHostKeepsClass = async (page: Page, path: string, host: string, className: string) => {
  await page.goto(path)
  await expect(page.locator(host)).toHaveCount(1)
  await expect(page.locator(host)).toHaveClass(new RegExp(`\\b${className}\\b`))
}

/** The opening tags of every element the served HTML marks as `islandKey`. */
const servedHostTags = async (page: Page, path: string, islandKey: string) => {
  const response = await page.request.get(path)
  expect(response.status()).toBe(200)
  const html = await response.text()
  return html.match(new RegExp(`<[a-z]+\\b[^>]*\\bdata-island="${islandKey}"[^>]*>`, 'g')) ?? []
}

/** The login page of a CRM, with the sign-in form the author wrote. */
const loginApp = (form: Record<string, unknown>) =>
  ({
    name: 'island-host-auth',
    auth: {
      strategies: [{ type: 'emailAndPassword' }, { type: 'oauth', providers: ['google'] }],
    },
    pages: [
      {
        name: 'login',
        path: '/login',
        meta: { lang: 'en-US', title: 'Sign in', description: 'Sign in to the CRM' },
        components: [
          { type: 'text', element: 'h1', content: 'Sign in to Harbor CRM' },
          { type: 'form', props: { id: 'sign-in' }, ...form },
        ],
      },
    ],
  }) as never

/** Google credentials Better Auth needs to draw its button; never used outbound. */
const GOOGLE_ENV = {
  GOOGLE_CLIENT_ID: 'test-google-client-id',
  GOOGLE_CLIENT_SECRET: 'test-google-client-secret',
}

/** An intranet sidebar that folds into a drawer below `md`. */
const foldingSidebar = {
  type: 'sidebar',
  drawer: { below: 'md', label: 'Intranet menu' },
  groups: [
    {
      label: 'Team',
      items: [
        { label: 'Directory', href: '/directory', icon: 'users' },
        { label: 'Announcements', href: '/announcements', icon: 'megaphone' },
      ],
    },
  ],
} as const

/**
 * One server-rendered component of each kind that writes its own element, each
 * in a box the test can scope to. The props are the design-system catalogue
 * specimens, so each one is a realistic, validating instance.
 */
const SELF_WRITTEN_SPECIMENS = [
  {
    type: 'field',
    fieldLabel: 'Full name',
    fieldDescription: 'As it appears on the invoice',
    children: [{ type: 'input' }],
  },
  { type: 'theme-toggle' },
  {
    type: 'progress',
    progressValue: 65,
    progressMax: 100,
    showLabel: true,
    props: { label: 'Import' },
  },
  {
    type: 'skeleton',
    skeletonVariant: 'text',
    skeletonWidth: '70%',
    skeletonHeight: '0.6rem',
    animate: false,
  },
  {
    type: 'empty',
    emptyTitle: 'No invoices yet.',
    emptyDescription: 'Create the first one to see it here.',
  },
  {
    type: 'marquee',
    children: [{ type: 'text', element: 'span', content: 'One file, one app · ' }],
  },
  { type: 'time-picker', timeFormat: '24h', minuteStep: 15, props: { label: 'Due time' } },
] as const

/** The types under test, in the order the boxes are drawn. */
const SELF_WRITTEN_TYPES: readonly string[] = SELF_WRITTEN_SPECIMENS.map(({ type }) => type)

const SELF_WRITTEN_COMPONENTS = SELF_WRITTEN_SPECIMENS.map((component) => ({
  type: 'container',
  props: { id: `box-${component.type}` },
  children: [component],
}))

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-ISLAND-HOST-CONTRACT: island hosts name their type and keep their class', () => {
  // ==========================================================================
  // 1. Every island host names its type (001–027)
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-001: a rich-text-editor host names its type',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a release-notes editor holding a draft
      await bootPage(startServerWithSchema, '/notes', [
        {
          type: 'rich-text-editor',
          label: 'Release notes',
          name: 'notes',
          value: '<p>Draft for the September release</p>',
        },
      ])
      // WHEN: the page is opened and the editor has mounted
      // THEN: exactly one element names the type `rich-text-editor`
      await expectIslandNamesItsType(page, '/notes', 'rich-text-editor', 'rich-text-editor')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-002: a code-editor host names its type',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a JSON editor holding a webhook payload
      await bootPage(startServerWithSchema, '/payload', [
        {
          type: 'code-editor',
          label: 'Webhook payload',
          name: 'payload',
          language: 'json',
          value: '{ "event": "deal.won" }',
        },
      ])
      // WHEN: the page is opened and the editor has mounted
      // THEN: exactly one element names the type `code-editor`
      await expectIslandNamesItsType(page, '/payload', 'code-editor', 'code-editor')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-003: a date-range-picker host names its type',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a reporting-period control
      await bootPage(startServerWithSchema, '/report', [
        {
          type: 'date-range-picker',
          label: 'Reporting period',
          name: 'period',
          placeholder: 'Pick a range',
        },
      ])
      // WHEN: the page is opened and the picker has mounted
      // THEN: exactly one element names the type `date-range-picker`
      await expectIslandNamesItsType(page, '/report', 'date-range-picker', 'date-range-picker')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-004: a record-picker host names its type',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a contact picker over the contacts table
      await bootPage(
        startServerWithSchema,
        '/assign',
        [
          {
            type: 'record-picker',
            dataSource: { table: 'contacts' },
            placeholder: 'Choose a contact',
          },
        ],
        [CONTACTS_TABLE]
      )
      // WHEN: the page is opened and the picker has mounted
      // THEN: exactly one element names the type `record-picker`
      await expectIslandNamesItsType(page, '/assign', 'record-picker', 'record-picker')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-005: a number-input host names its type',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a seat-count stepper
      await bootPage(startServerWithSchema, '/seats', [
        {
          type: 'number-input',
          min: 1,
          max: 20,
          step: 1,
          defaultValue: 2,
          props: { name: 'seats', 'aria-label': 'Seats' },
        },
      ])
      // WHEN: the page is opened and the stepper has mounted
      // THEN: exactly one element names the type `number-input`
      await expectIslandNamesItsType(page, '/seats', 'number-input', 'number-input')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-006: a slider host names its type',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a discount slider in steps of five
      await bootPage(startServerWithSchema, '/discount', [
        {
          type: 'slider',
          min: 0,
          max: 100,
          step: 5,
          defaultValue: 40,
          props: { 'aria-label': 'Discount' },
        },
      ])
      // WHEN: the page is opened and the slider has mounted
      // THEN: exactly one element names the type `slider`
      await expectIslandNamesItsType(page, '/discount', 'slider', 'slider')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-007: a checkbox host names its type',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a ticked "send me a copy" checkbox
      await bootPage(startServerWithSchema, '/copy', [
        { type: 'checkbox', checked: true, props: { 'aria-label': 'Send me a copy' } },
      ])
      // WHEN: the page is opened and the checkbox has mounted
      // THEN: exactly one element names the type `checkbox`
      await expectIslandNamesItsType(page, '/copy', 'checkbox', 'checkbox')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-008: a switch host names its type',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an email-notifications switch
      await bootPage(startServerWithSchema, '/notifications', [
        { type: 'switch', props: { 'aria-label': 'Email notifications' } },
      ])
      // WHEN: the page is opened and the switch has mounted
      // THEN: exactly one element names the type `switch`
      await expectIslandNamesItsType(page, '/notifications', 'switch', 'switch')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-009: a radio-group host names its type',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a billing-cycle choice
      await bootPage(startServerWithSchema, '/billing', [
        {
          type: 'radio-group',
          options: [
            { value: 'monthly', label: 'Monthly' },
            { value: 'yearly', label: 'Yearly' },
          ],
        },
      ])
      // WHEN: the page is opened and the group has mounted
      // THEN: exactly one element names the type `radio-group`
      await expectIslandNamesItsType(page, '/billing', 'radio-group', 'radio-group')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-010: a date-picker host names its type',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a due-date picker
      await bootPage(startServerWithSchema, '/due', [
        { type: 'date-picker', props: { 'aria-label': 'Due date' } },
      ])
      // WHEN: the page is opened and the picker has mounted
      // THEN: exactly one element names the type `date-picker`
      await expectIslandNamesItsType(page, '/due', 'date-picker', 'date-picker')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-011: a select host names its type',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a deal-stage select opening on "Open"
      await bootPage(startServerWithSchema, '/stage', [
        {
          type: 'select',
          options: [
            { value: 'open', label: 'Open' },
            { value: 'won', label: 'Won' },
          ],
          defaultValue: 'open',
          props: { 'aria-label': 'Stage' },
        },
      ])
      // WHEN: the page is opened and the select has mounted
      // THEN: exactly one element names the type `select`
      await expectIslandNamesItsType(page, '/stage', 'select', 'select')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-012: an accordion host names its type',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a one-question FAQ accordion
      await bootPage(startServerWithSchema, '/faq', [
        { type: 'accordion', children: [{ type: 'text', content: 'How do I export my data?' }] },
      ])
      // WHEN: the page is opened and the accordion has mounted
      // THEN: exactly one element names the type `accordion`
      await expectIslandNamesItsType(page, '/faq', 'accordion', 'accordion')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-013: a dialog host names its type',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an invite dialog opened by a button
      await bootPage(startServerWithSchema, '/team', [
        {
          type: 'button',
          content: 'Invite a teammate',
          props: { interactions: { click: { modal: 'invite-dialog' } } },
        },
        {
          type: 'dialog',
          title: 'Invite a teammate',
          description: 'They will get an email with a sign-in link.',
          props: { id: 'invite-dialog' },
          children: [{ type: 'text', content: 'Invitations expire after seven days.' }],
        },
      ])
      // WHEN: the page is opened and the dialog island has mounted (closed)
      // THEN: exactly one element names the type `dialog`
      await expectIslandNamesItsType(page, '/team', 'dialog', 'dialog')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-014: an alert-dialog host names its type',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a delete confirmation
      await bootPage(startServerWithSchema, '/deal', [
        {
          type: 'alert-dialog',
          content: 'Delete the Harbor renewal deal?',
          confirmLabel: 'Delete',
          cancelLabel: 'Keep',
        },
      ])
      // WHEN: the page is opened and the confirmation has mounted
      // THEN: exactly one element names the type `alert-dialog`
      await expectIslandNamesItsType(page, '/deal', 'alert-dialog', 'alert-dialog')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-015: a sheet host names its type',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a help drawer with authored children
      await bootPage(startServerWithSchema, '/help', [
        {
          type: 'sheet',
          id: 'help-drawer',
          children: [{ type: 'text', content: 'Keyboard shortcuts' }],
        },
      ])
      // WHEN: the page is opened and the drawer has mounted (closed)
      // THEN: exactly one element names the type `sheet`
      await expectIslandNamesItsType(page, '/help', 'sheet', 'sheet')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-016: a popover host names its type',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a visibility hint behind a button
      await bootPage(startServerWithSchema, '/share', [
        {
          type: 'popover',
          content: 'Visible to your team only',
          children: [{ type: 'button', content: 'Who can see this?' }],
        },
      ])
      // WHEN: the page is opened and the popover has mounted
      // THEN: exactly one element names the type `popover`
      await expectIslandNamesItsType(page, '/share', 'popover', 'popover')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-017: a tooltip host names its type',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a share button with a tooltip
      await bootPage(startServerWithSchema, '/link', [
        {
          type: 'tooltip',
          tooltipContent: 'Copies the link to this deal',
          children: [{ type: 'button', content: 'Share' }],
        },
      ])
      // WHEN: the page is opened and the tooltip has mounted
      // THEN: exactly one element names the type `tooltip`
      await expectIslandNamesItsType(page, '/link', 'tooltip', 'tooltip')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-018: a context-menu host names its type',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a rename / archive context menu attached to a file row
      await bootPage(startServerWithSchema, '/files', [
        {
          type: 'context-menu',
          menuItems: [{ label: 'Rename' }, { label: 'Archive' }],
          children: [{ type: 'text', content: 'invoice-2041.pdf' }],
        },
      ])
      // WHEN: the page is opened and the menu has mounted
      // THEN: exactly one element names the type `context-menu`
      await expectIslandNamesItsType(page, '/files', 'context-menu', 'context-menu')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-019: a hover-card host names its type',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an owner name with a profile card on hover
      await bootPage(startServerWithSchema, '/owner', [
        {
          type: 'hover-card',
          content: 'Camille Roux, account lead',
          children: [{ type: 'text', content: 'Camille' }],
        },
      ])
      // WHEN: the page is opened and the card has mounted
      // THEN: exactly one element names the type `hover-card`
      await expectIslandNamesItsType(page, '/owner', 'hover-card', 'hover-card')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-020: a drop-zone file-upload host names its type',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an image drop zone
      await bootPage(startServerWithSchema, '/logo', [
        { type: 'file-upload', dropZone: true, accept: 'image/*' },
      ])
      // WHEN: the page is opened and the drop zone has mounted
      // THEN: exactly one element names the type `file-upload`
      await expectIslandNamesItsType(page, '/logo', 'file-upload', 'file-upload')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-021: a page-scoped search-input host names its type',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a handbook search box
      await bootPage(startServerWithSchema, '/handbook', [
        { type: 'search-input', scope: 'page', placeholder: 'Search the handbook' },
      ])
      // WHEN: the page is opened and the search box has mounted
      // THEN: exactly one element names the type `search-input`
      await expectIslandNamesItsType(page, '/handbook', 'search-input', 'search-input')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-022: a resizable host names its type',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an inbox beside a message pane
      await bootPage(startServerWithSchema, '/inbox', [
        {
          type: 'resizable',
          children: [
            { type: 'text', content: 'Inbox' },
            { type: 'text', content: 'Message' },
          ],
        },
      ])
      // WHEN: the page is opened and the resize handle has mounted
      // THEN: exactly one element names the type `resizable`
      await expectIslandNamesItsType(page, '/inbox', 'resizable', 'resizable')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-023: a toggle host names its type',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a bold toggle, released
      await bootPage(startServerWithSchema, '/format', [
        { type: 'toggle', pressed: false, props: { 'aria-label': 'Bold' } },
      ])
      // WHEN: the page is opened and the toggle has mounted
      // THEN: exactly one element names the type `toggle`
      await expectIslandNamesItsType(page, '/format', 'toggle', 'toggle')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-024: a toggle-group host names its type',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a day / week range switch
      await bootPage(startServerWithSchema, '/range', [
        {
          type: 'toggle-group',
          options: [
            { value: 'day', label: 'Day' },
            { value: 'week', label: 'Week' },
          ],
        },
      ])
      // WHEN: the page is opened and the group has mounted
      // THEN: exactly one element names the type `toggle-group`
      await expectIslandNamesItsType(page, '/range', 'toggle-group', 'toggle-group')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-025: a scroll-area host names its type',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a bounded changelog pane
      await bootPage(startServerWithSchema, '/changelog', [
        {
          type: 'scroll-area',
          scrollAreaHeight: '12rem',
          children: [{ type: 'text', content: 'Changelog entry' }],
        },
      ])
      // WHEN: the page is opened and the scroll area has mounted
      // THEN: exactly one element names the type `scroll-area`
      await expectIslandNamesItsType(page, '/changelog', 'scroll-area', 'scroll-area')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-026: a navigation-menu host names its type',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a two-entry site menu
      await bootPage(startServerWithSchema, '/menu', [
        {
          type: 'navigation-menu',
          navItems: [
            { label: 'Docs', href: '/docs' },
            { label: 'Pricing', href: '/pricing' },
          ],
        },
      ])
      // WHEN: the page is opened and the menu has mounted
      // THEN: exactly one element names the type `navigation-menu`
      await expectIslandNamesItsType(page, '/menu', 'navigation-menu', 'navigation-menu')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-027: a menubar host names its type',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a File menu with one command
      await bootPage(startServerWithSchema, '/editor', [
        { type: 'menubar', menus: [{ label: 'File', items: [{ label: 'New deal' }] }] },
      ])
      // WHEN: the page is opened and the menubar has mounted
      // THEN: exactly one element names the type `menubar`
      await expectIslandNamesItsType(page, '/editor', 'menubar', 'menubar')
    }
  )

  // ==========================================================================
  // 2. Every data island host keeps its author class (028–034)
  // ==========================================================================

  const DEALS_TABLE = {
    id: 2,
    name: 'deals',
    permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    fields: [
      { id: 1, name: 'name', type: 'single-line-text' },
      { id: 2, name: 'stage', type: 'single-select', options: ['Lead', 'Won'] },
      { id: 3, name: 'value', type: 'number' },
      { id: 4, name: 'close_date', type: 'date' },
    ],
  } as const

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-028: a table-bound grid keeps the class its author declared',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a deals grid declaring `props.className: deals-ledger`
      await bootPage(
        startServerWithSchema,
        '/ledger',
        [{ type: 'table', dataSource: { table: 'deals' }, props: { className: 'deals-ledger' } }],
        [DEALS_TABLE]
      )
      // WHEN: the page is opened
      // THEN: the class is on the grid host, beside the shell chrome it already carries
      await expectHostKeepsClass(page, '/ledger', '[data-island="table"]', 'deals-ledger')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-029: a calendar keeps the class its author declared',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a close-date calendar declaring `props.className: close-calendar`
      await bootPage(
        startServerWithSchema,
        '/closing',
        [
          {
            type: 'event-calendar',
            dataSource: { table: 'deals' },
            dateField: 'close_date',
            labelField: 'name',
            props: { className: 'close-calendar' },
          },
        ],
        [DEALS_TABLE]
      )
      // WHEN: the page is opened
      // THEN: the class is on the calendar host
      await expectHostKeepsClass(
        page,
        '/closing',
        '[data-island="event-calendar"]',
        'close-calendar'
      )
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-030: a gallery keeps the class its author declared',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a deal gallery declaring `props.className: deal-wall`
      await bootPage(
        startServerWithSchema,
        '/wall',
        [
          {
            type: 'gallery',
            dataSource: { table: 'deals' },
            galleryCard: { children: [{ type: 'text', element: 'h3', content: '$record.name' }] },
            props: { className: 'deal-wall' },
          },
        ],
        [DEALS_TABLE]
      )
      // WHEN: the page is opened
      // THEN: the class is on the gallery host
      await expectHostKeepsClass(page, '/wall', '[data-island="gallery"]', 'deal-wall')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-031: a chart keeps the class its author declared',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a deals-by-stage bar chart declaring `props.className: stage-chart`
      await bootPage(
        startServerWithSchema,
        '/stages',
        [
          {
            type: 'chart',
            chartType: 'bar',
            dataSource: { table: 'deals' },
            props: { className: 'stage-chart' },
          },
        ],
        [DEALS_TABLE]
      )
      // WHEN: the page is opened
      // THEN: the class is on the chart host
      await expectHostKeepsClass(page, '/stages', '[data-island="chart"]', 'stage-chart')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-032: a kpi keeps the class its author declared',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a pipeline-value tile declaring `props.className: pipeline-total`
      await bootPage(
        startServerWithSchema,
        '/totals',
        [
          {
            type: 'kpi',
            label: 'Pipeline value',
            dataSource: { table: 'deals' },
            kpiAggregate: { function: 'sum', field: 'value' },
            props: { className: 'pipeline-total' },
          },
        ],
        [DEALS_TABLE]
      )
      // WHEN: the page is opened
      // THEN: the class is on the tile host
      await expectHostKeepsClass(page, '/totals', '[data-island="kpi"]', 'pipeline-total')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-033: a table-bound timeline keeps the class its author declared',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a close-date Gantt declaring `props.className: close-plan`
      await bootPage(
        startServerWithSchema,
        '/plan',
        [
          {
            type: 'timeline',
            dataSource: { table: 'deals' },
            props: {
              startField: 'close_date',
              endField: 'close_date',
              labelField: 'name',
              className: 'close-plan',
            },
          },
        ],
        [DEALS_TABLE]
      )
      // WHEN: the page is opened
      // THEN: the class is on the Gantt host
      await expectHostKeepsClass(page, '/plan', '[data-island="timeline"]', 'close-plan')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-034: an ai-chat keeps the class its author declared',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an assistant panel declaring `props.className: assistant-panel`,
      // on a server with no AI provider — the notice it renders then is still
      // the component the author placed and sized
      await bootPage(startServerWithSchema, '/assistant', [
        { type: 'ai-chat', props: { className: 'assistant-panel' } },
      ])
      // WHEN: the page is opened
      // THEN: the class is on the element that names the type `ai-chat`
      await expectHostKeepsClass(
        page,
        '/assistant',
        '[data-component-type="ai-chat"]',
        'assistant-panel'
      )
    }
  )

  // ==========================================================================
  // @regression — one walk through a representative host of each promise
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-REGRESSION: every island host on a settings page is found by its type and keeps its class',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      const stamp = async (
        path: string,
        key: string,
        components: readonly unknown[],
        type: string = key
      ) => {
        // Every boot declares both tables: a re-boot inside one test reuses the
        // same database, and a boot that dropped a table would be refused as
        // destructive before the step under test ran.
        await bootPage(startServerWithSchema, path, components, [CONTACTS_TABLE, DEALS_TABLE])
        await expectIslandNamesItsType(page, path, key, type)
      }

      await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-001: rich-text-editor', () =>
        stamp('/notes', 'rich-text-editor', [
          {
            type: 'rich-text-editor',
            label: 'Release notes',
            name: 'notes',
            value: '<p>Draft</p>',
          },
        ]))

      await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-002: code-editor', () =>
        stamp('/payload', 'code-editor', [
          {
            type: 'code-editor',
            label: 'Webhook payload',
            name: 'payload',
            language: 'json',
            value: '{}',
          },
        ]))

      await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-003: date-range-picker', () =>
        stamp('/report', 'date-range-picker', [
          { type: 'date-range-picker', label: 'Reporting period', name: 'period' },
        ]))

      await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-004: record-picker', () =>
        stamp('/assign', 'record-picker', [
          { type: 'record-picker', dataSource: { table: 'contacts' } },
        ]))

      await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-005: number-input', () =>
        stamp('/seats', 'number-input', [
          { type: 'number-input', min: 1, max: 20, props: { 'aria-label': 'Seats' } },
        ]))

      await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-006: slider', () =>
        stamp('/discount', 'slider', [
          { type: 'slider', min: 0, max: 100, props: { 'aria-label': 'Discount' } },
        ]))

      await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-007: checkbox', () =>
        stamp('/copy', 'checkbox', [
          { type: 'checkbox', props: { 'aria-label': 'Send me a copy' } },
        ]))

      await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-008: switch', () =>
        stamp('/notifications', 'switch', [
          { type: 'switch', props: { 'aria-label': 'Email notifications' } },
        ]))

      await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-009: radio-group', () =>
        stamp('/billing', 'radio-group', [
          { type: 'radio-group', options: [{ value: 'monthly', label: 'Monthly' }] },
        ]))

      await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-010: date-picker', () =>
        stamp('/due', 'date-picker', [
          { type: 'date-picker', props: { 'aria-label': 'Due date' } },
        ]))

      await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-011: select', () =>
        stamp('/stage', 'select', [
          {
            type: 'select',
            options: [{ value: 'open', label: 'Open' }],
            props: { 'aria-label': 'Stage' },
          },
        ]))

      await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-012: accordion', () =>
        stamp('/faq', 'accordion', [
          { type: 'accordion', children: [{ type: 'text', content: 'How do I export my data?' }] },
        ]))

      await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-013: dialog', () =>
        stamp('/team', 'dialog', [
          {
            type: 'button',
            content: 'Invite',
            props: { interactions: { click: { modal: 'invite-dialog' } } },
          },
          {
            type: 'dialog',
            title: 'Invite a teammate',
            props: { id: 'invite-dialog' },
            children: [{ type: 'text', content: 'Seven days.' }],
          },
        ]))

      await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-014: alert-dialog', () =>
        stamp('/deal', 'alert-dialog', [
          { type: 'alert-dialog', content: 'Delete this deal?', confirmLabel: 'Delete' },
        ]))

      await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-015: sheet', () =>
        stamp('/help', 'sheet', [
          { type: 'sheet', id: 'help-drawer', children: [{ type: 'text', content: 'Shortcuts' }] },
        ]))

      await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-016: popover', () =>
        stamp('/share', 'popover', [
          {
            type: 'popover',
            content: 'Team only',
            children: [{ type: 'button', content: 'Who?' }],
          },
        ]))

      await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-017: tooltip', () =>
        stamp('/link', 'tooltip', [
          {
            type: 'tooltip',
            tooltipContent: 'Copies the link',
            children: [{ type: 'button', content: 'Share' }],
          },
        ]))

      await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-018: context-menu', () =>
        stamp('/files', 'context-menu', [
          {
            type: 'context-menu',
            menuItems: [{ label: 'Rename' }],
            children: [{ type: 'text', content: 'invoice-2041.pdf' }],
          },
        ]))

      await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-019: hover-card', () =>
        stamp('/owner', 'hover-card', [
          {
            type: 'hover-card',
            content: 'Account lead',
            children: [{ type: 'text', content: 'Camille' }],
          },
        ]))

      await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-020: file-upload', () =>
        stamp('/logo', 'file-upload', [{ type: 'file-upload', dropZone: true }]))

      await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-021: search-input', () =>
        stamp('/handbook', 'search-input', [{ type: 'search-input', scope: 'page' }]))

      await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-022: resizable', () =>
        stamp('/inbox', 'resizable', [
          {
            type: 'resizable',
            children: [
              { type: 'text', content: 'Inbox' },
              { type: 'text', content: 'Message' },
            ],
          },
        ]))

      await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-076: type: split-pane is refused at boot, naming type: resizable', async () => {
        await expect(
          bootPage(startServerWithSchema, '/inbox', [
            { type: ['split', 'pane'].join('-'), children: [{ type: 'text', content: 'Inbox' }] },
          ])
        ).rejects.toThrow(/`split-pane` is now `resizable`/)
      })

      await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-023: toggle', () =>
        stamp('/format', 'toggle', [{ type: 'toggle', props: { 'aria-label': 'Bold' } }]))

      await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-024: toggle-group', () =>
        stamp('/range', 'toggle-group', [
          { type: 'toggle-group', options: [{ value: 'day', label: 'Day' }] },
        ]))

      await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-025: scroll-area', () =>
        stamp('/changelog', 'scroll-area', [
          {
            type: 'scroll-area',
            scrollAreaHeight: '12rem',
            children: [{ type: 'text', content: 'Entry' }],
          },
        ]))

      await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-026: navigation-menu', () =>
        stamp('/menu', 'navigation-menu', [
          { type: 'navigation-menu', navItems: [{ label: 'Docs', href: '/docs' }] },
        ]))

      await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-027: menubar', () =>
        stamp('/editor', 'menubar', [
          { type: 'menubar', menus: [{ label: 'File', items: [{ label: 'New deal' }] }] },
        ]))

      const classed = async (
        path: string,
        host: string,
        className: string,
        component: Record<string, unknown>
      ) => {
        await bootPage(
          startServerWithSchema,
          path,
          [{ ...component, props: { ...(component['props'] as object), className } }],
          [CONTACTS_TABLE, DEALS_TABLE]
        )
        await expectHostKeepsClass(page, path, host, className)
      }

      await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-028: table', () =>
        classed('/ledger', '[data-island="table"]', 'deals-ledger', {
          type: 'table',
          dataSource: { table: 'deals' },
        }))

      await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-029: calendar', () =>
        classed('/closing', '[data-island="event-calendar"]', 'close-calendar', {
          type: 'event-calendar',
          dataSource: { table: 'deals' },
          dateField: 'close_date',
          labelField: 'name',
        }))

      await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-030: gallery', () =>
        classed('/wall', '[data-island="gallery"]', 'deal-wall', {
          type: 'gallery',
          dataSource: { table: 'deals' },
        }))

      await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-031: chart', () =>
        classed('/stages', '[data-island="chart"]', 'stage-chart', {
          type: 'chart',
          chartType: 'bar',
          dataSource: { table: 'deals' },
        }))

      await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-032: kpi', () =>
        classed('/totals', '[data-island="kpi"]', 'pipeline-total', {
          type: 'kpi',
          label: 'Pipeline value',
          dataSource: { table: 'deals' },
        }))

      await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-033: timeline', () =>
        classed('/plan', '[data-island="timeline"]', 'close-plan', {
          type: 'timeline',
          dataSource: { table: 'deals' },
          props: { startField: 'close_date', endField: 'close_date', labelField: 'name' },
        }))

      await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-034: ai-chat', () =>
        classed('/assistant', '[data-component-type="ai-chat"]', 'assistant-panel', {
          type: 'ai-chat',
        }))

      // ── Story: APP-DESIGN-SYSTEM-ISLAND-HOST-REGRESSION-2 ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-REGRESSION-2: a record drawer is found by its type, and every control that stands alone on its page works — APP-DESIGN-SYSTEM-ISLAND-HOST-035: record drawer', async () => {
          await bootPage(
            freshOnFirstBoot(startServerWithSchema),
            '/pipeline',
            [dealDrawer],
            [DEALS_TABLE]
          )
          await executeQuery("INSERT INTO deals (name, stage) VALUES ('Harbor renewal', 'Lead')")
          await page.goto('/pipeline?record=1')
          await expect(page.getByRole('dialog')).toContainText('Harbor renewal')
          await expect(page.locator('[data-component-type="sheet"]')).toHaveCount(1)
        })

        await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-036: row-expand drawer', async () => {
          await bootPage(
            startServerWithSchema,
            '/deals',
            [{ type: 'table', dataSource: { table: 'deals' }, rowExpand: true }],
            [DEALS_TABLE]
          )
          await page.goto('/deals')
          await page.getByRole('row').filter({ hasText: 'Harbor renewal' }).click()
          await expect(page.getByRole('dialog')).toBeVisible()
          await expect(page.locator('[data-component-type="sheet"]')).toHaveCount(1)
        })

        await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-037: toggle', async () => {
          await bootPage(
            startServerWithSchema,
            '/format',
            [{ type: 'toggle', pressed: false, props: { label: 'Bold' } }],
            [DEALS_TABLE]
          )
          await page.goto('/format')
          const bold = page.getByRole('button', { name: 'Bold' })
          await bold.click()
          await expect(bold).toHaveAttribute('aria-pressed', 'true')
        })

        await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-038: toggle-group', async () => {
          await bootPage(
            startServerWithSchema,
            '/range',
            [
              {
                type: 'toggle-group',
                options: [
                  { value: 'day', label: 'Day' },
                  { value: 'week', label: 'Week' },
                ],
              },
            ],
            [DEALS_TABLE]
          )
          await page.goto('/range')
          await page.getByRole('button', { name: 'Week' }).click()
          await expect(page.getByRole('button', { name: 'Week' })).toHaveAttribute(
            'aria-pressed',
            'true'
          )
        })

        await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-039: scroll-area', async () => {
          await bootPage(
            startServerWithSchema,
            '/changelog',
            [
              {
                type: 'scroll-area',
                scrollAreaHeight: '12rem',
                children: [{ type: 'text', element: 'p', content: 'Release 0.40.0 shipped' }],
              },
            ],
            [DEALS_TABLE]
          )
          await page.goto('/changelog')
          await expect(page.locator('[data-island="scroll-area"][data-island-ready]')).toHaveCount(
            1
          )
        })

        await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-040: navigation-menu', async () => {
          await bootPage(
            startServerWithSchema,
            '/menu',
            [
              {
                type: 'navigation-menu',
                navItems: [{ label: 'Products', children: [{ label: 'CRM', href: '/crm' }] }],
              },
            ],
            [DEALS_TABLE]
          )
          await page.goto('/menu')
          await page.getByRole('button', { name: 'Products' }).click()
          await expect(
            page.locator('[data-slot="navigation-menu-content"]').getByRole('link', { name: 'CRM' })
          ).toBeVisible()
        })

        await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-041: menubar', async () => {
          await bootPage(
            startServerWithSchema,
            '/editor',
            [{ type: 'menubar', menus: [{ label: 'File', items: [{ label: 'New deal' }] }] }],
            [DEALS_TABLE]
          )
          await page.goto('/editor')
          await page
            .getByRole('button', { name: 'File' })
            .or(page.getByRole('menuitem', { name: 'File' }))
            .first()
            .click()
          await expect(page.getByRole('menuitem', { name: 'New deal' })).toBeVisible()
        })
      }

      // ── Story: APP-DESIGN-SYSTEM-ISLAND-HOST-REGRESSION-3 ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-REGRESSION-3: a tab set made an address and every self-written component are found by their type — APP-DESIGN-SYSTEM-ISLAND-HOST-043: self-written components', async () => {
          await bootPage(
            freshOnFirstBoot(startServerWithSchema),
            '/settings',
            SELF_WRITTEN_COMPONENTS
          )
          await page.goto('/settings')
          for (const type of SELF_WRITTEN_TYPES) {
            await expect(page.locator(`#box-${type} [data-component-type="${type}"]`)).toHaveCount(
              1
            )
          }
        })

        await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-042: tabs bound to a page query', async () => {
          await startServerWithSchema({
            name: 'island-host-tabs-address-rollup',
            pages: [
              {
                name: 'products',
                path: '/products',
                meta: { lang: 'en-US', title: 'Products', description: 'Products by view' },
                query: { view: { default: 'all', enum: ['all', 'reorder'] } },
                components: [
                  {
                    type: 'tabs',
                    defaultTab: '$query.view',
                    panels: [
                      { id: 'all', label: 'All products' },
                      { id: 'reorder', label: 'Reorder list' },
                    ],
                    children: [
                      { type: 'text', element: 'p', content: 'Every product we stock.' },
                      {
                        type: 'text',
                        element: 'p',
                        content: 'Products under their reorder point.',
                      },
                    ],
                  },
                ],
              },
            ],
          } as never)
          await page.goto('/products?view=reorder')
          await expect(page.locator('[data-component-type="tabs"]')).toHaveCount(1)
        })
      }

      // ── Story: APP-DESIGN-SYSTEM-ISLAND-HOST-REGRESSION-4 ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-REGRESSION-4: a record drawer, a sign-in form and a sidebar fold are each named on their island host — APP-DESIGN-SYSTEM-ISLAND-HOST-044: bound record drawer', async () => {
          // Re-boot: this story's first boot, on a fresh database
          await bootPage(
            freshOnFirstBoot(startServerWithSchema),
            '/pipeline',
            [dealDrawer],
            [DEALS_TABLE]
          )
          await executeQuery("INSERT INTO deals (name, stage) VALUES ('Harbor renewal', 'Lead')")
          const served = await servedHostTags(page, '/pipeline', 'record-drawer')
          expect(served[0]).toContain('data-component-type="sheet"')
          await page.goto('/pipeline?record=1')
          await expect(page.getByRole('dialog')).toContainText('Harbor renewal')
          await expect(
            page.locator('[data-island="record-drawer"][data-component-type="sheet"]')
          ).toHaveCount(1)
          await expect(page.locator('[data-component-type="sheet"]')).toHaveCount(1)
        })

        await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-045: row-expand drawer', async () => {
          // Re-boot: the row-expand page over this story's deals, after the drawer page above
          await bootPage(
            startServerWithSchema,
            '/deals',
            [{ type: 'table', dataSource: { table: 'deals' }, rowExpand: true }],
            [DEALS_TABLE]
          )
          await page.goto('/deals')
          await page.getByRole('row').filter({ hasText: 'Harbor renewal' }).click()
          await expect(page.getByRole('dialog')).toBeVisible()
          await expect(
            page.locator('[data-island="record-drawer"][data-component-type="sheet"]')
          ).toHaveCount(1)
        })

        await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-046: email sign-in form', async () => {
          // The login app declares no `deals`: empty it, or the boot refuses to
          // drop a table that still holds the deal the drawer steps inserted.
          await emptyAppTables(executeQuery)
          await startServerWithSchema(
            loginApp({ action: { type: 'auth', method: 'login', onSuccess: { navigate: '/' } } })
          )
          await page.goto('/login')
          await waitForIslandReady(page, '[data-island="auth-form"]')
          await expect(
            page.locator('[data-island="auth-form"][data-component-type="form"]')
          ).toHaveCount(1)
        })

        await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-047: Google sign-in form', async () => {
          await startServerWithSchema(
            loginApp({
              action: { type: 'auth', method: 'login', strategy: 'oauth', provider: 'google' },
            }),
            { env: GOOGLE_ENV }
          )
          await page.goto('/login')
          await waitForIslandReady(page, '[data-island="auth-form"]')
          await expect(
            page.locator('[data-island="auth-form"][data-component-type="form"]')
          ).toHaveCount(1)
        })

        await test.step('APP-DESIGN-SYSTEM-ISLAND-HOST-048: sidebar fold', async () => {
          await bootPage(startServerWithSchema, '/directory', [
            foldingSidebar,
            { type: 'text', element: 'h1', content: 'Team directory' },
          ])
          await page.setViewportSize({ width: 390, height: 844 })
          await page.goto('/directory')
          await waitForIslandReady(page, '[data-island="sidebar-drawer"]')
          await expect(
            page.locator('[data-island="sidebar-drawer"][data-component-type="sheet"]')
          ).toHaveCount(1)
        })
      }
    }
  )

  // ==========================================================================
  // 3. A drawer opened on a record names its type (035–036)
  //
  // `-015` covers the drawer that holds authored children. A drawer bound to a table is served by a
  // different host — the `record-drawer` island, written by `record-bound-drawer.tsx`, and the same
  // host a grid's `rowExpand` synthesises (`row-expand-drawer-host.tsx`). No other overlay binds a
  // record (`dialog`, `popover` and `hover-card` take no `dataSource`), so these two hosts are the
  // whole of the record-bound set.
  // ==========================================================================

  /** One deal, and the drawer that reads it. */
  const dealDrawer = {
    type: 'sheet',
    id: 'deal-detail',
    canEdit: false,
    dataSource: { table: 'deals' },
    recordFields: [
      { name: 'name', type: 'single-line-text', label: 'Deal' },
      { name: 'stage', type: 'single-select', label: 'Stage' },
    ],
  } as const

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-035: a drawer bound to a table names its type, closed and opened on a record',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a page holding the deal drawer, and one deal
      await bootPage(startServerWithSchema, '/pipeline', [dealDrawer], [DEALS_TABLE])
      await executeQuery("INSERT INTO deals (name, stage) VALUES ('Harbor renewal', 'Lead')")

      // WHEN: the page is opened with no record named
      await page.goto('/pipeline')
      await waitForIslandReady(page, '[data-island="record-drawer"]')

      // THEN: exactly one element names the type `sheet`, though it is closed
      await expect(page.locator('[data-component-type="sheet"]')).toHaveCount(1)

      // WHEN: the drawer opens on the deal by its deep link
      await page.goto('/pipeline?record=1')
      await expect(page.getByRole('dialog')).toContainText('Harbor renewal')

      // THEN: still exactly one. Which element carries it — the island host, as
      // every other overlay does (`-015`), or the surface portaled out of it —
      // is `-044`'s criterion, not this one's (DEC-211).
      await expect(page.locator('[data-component-type="sheet"]')).toHaveCount(1)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-036: the drawer a grid row expands into names its type',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a deals grid whose rows expand into a record drawer
      await bootPage(
        startServerWithSchema,
        '/deals',
        [{ type: 'table', dataSource: { table: 'deals' }, rowExpand: true }],
        [DEALS_TABLE]
      )
      await executeQuery("INSERT INTO deals (name, stage) VALUES ('Harbor renewal', 'Lead')")

      // WHEN: the reader opens the deal from its row
      await page.goto('/deals')
      await page.getByRole('row').filter({ hasText: 'Harbor renewal' }).click()
      await expect(page.getByRole('dialog').locator('input').first()).toHaveValue('Harbor renewal')

      // THEN: the grid names `data-table` (DEC-183) and the drawer names `sheet`
      await expect(page.locator('[data-component-type="data-table"]')).toHaveCount(1)
      await expect(page.locator('[data-component-type="sheet"]')).toHaveCount(1)
    }
  )

  // ==========================================================================
  // 4. The five hosts that are interactive alone on a page (037–041)
  //
  // A page holding `toggle`, `toggle-group`, `scroll-area`, `navigation-menu` or `menubar` and no
  // other island still needs the hydration script: served without it, a toggle does not toggle and
  // a menu does not open. Each spec below puts ONE of them alone on a page.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-037: a toggle alone on a page presses when clicked',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a released Bold toggle, the only island on the page
      await bootPage(startServerWithSchema, '/format', [
        { type: 'toggle', pressed: false, props: { label: 'Bold' } },
      ])
      await page.goto('/format')
      const bold = page.getByRole('button', { name: 'Bold' })
      await expect(bold).toBeEnabled()
      await expect(bold).toHaveAttribute('aria-pressed', 'false')

      // WHEN: the reader clicks it
      await bold.click()

      // THEN: it is pressed
      await expect(bold).toHaveAttribute('aria-pressed', 'true')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-038: a toggle group alone on a page selects the item clicked',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a day / week range switch, the only island on the page
      await bootPage(startServerWithSchema, '/range', [
        {
          type: 'toggle-group',
          options: [
            { value: 'day', label: 'Day' },
            { value: 'week', label: 'Week' },
          ],
        },
      ])
      await page.goto('/range')
      const week = page.getByRole('button', { name: 'Week' })
      await expect(week).toBeVisible()

      // WHEN: the reader picks Week
      await week.click()

      // THEN: Week is the pressed item
      await expect(week).toHaveAttribute('aria-pressed', 'true')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-039: a scroll area alone on a page mounts its scrolling surface',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a 12rem changelog pane holding forty entries, the only island
      await bootPage(startServerWithSchema, '/changelog', [
        {
          type: 'scroll-area',
          scrollAreaHeight: '12rem',
          children: Array.from({ length: 40 }, (_, index) => ({
            type: 'text',
            element: 'p',
            content: `Release 0.${String(40 - index)}.0 shipped`,
          })),
        },
      ])

      // WHEN: the page is opened
      await page.goto('/changelog')

      // THEN: the scroll area mounts — its host reports ready, as every mounted
      // island does
      await expect(page.locator('[data-island="scroll-area"][data-island-ready]')).toHaveCount(1, {
        timeout: 10_000,
      })
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-040: a navigation menu alone on a page opens its submenu when its trigger is clicked',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a site menu whose Products entry opens a submenu, the only island
      await bootPage(startServerWithSchema, '/menu', [
        {
          type: 'navigation-menu',
          navItems: [
            {
              label: 'Products',
              children: [
                { label: 'CRM', href: '/crm' },
                { label: 'Helpdesk', href: '/helpdesk' },
              ],
            },
            { label: 'Pricing', href: '/pricing' },
          ],
        },
      ])
      await page.goto('/menu')

      // WHEN: the reader clicks Products
      const products = page.getByRole('button', { name: 'Products' })
      await products.click()

      // THEN: the trigger is expanded and its panel opens on its two links
      await expect(products).toHaveAttribute('aria-expanded', 'true')
      const panel = page.locator('[data-slot="navigation-menu-content"]')
      await expect(panel.getByRole('link', { name: 'CRM' })).toBeVisible()
      await expect(panel.getByRole('link', { name: 'Helpdesk' })).toBeVisible()
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-041: a menubar alone on a page opens a menu when its title is clicked',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a File menu with one command, the only island on the page
      await bootPage(startServerWithSchema, '/editor', [
        { type: 'menubar', menus: [{ label: 'File', items: [{ label: 'New deal' }] }] },
      ])
      await page.goto('/editor')
      const file = page
        .getByRole('button', { name: 'File' })
        .or(page.getByRole('menuitem', { name: 'File' }))
        .first()
      await expect(file).toBeVisible()

      // WHEN: the reader clicks File
      await file.click()

      // THEN: its command shows
      await expect(page.getByRole('menuitem', { name: 'New deal' })).toBeVisible()
    }
  )

  // ==========================================================================
  // 4. A tab set made an address, and the server-rendered components that
  //    write their own element (042–043)
  //
  // `042` guards a tab set whose `defaultTab` reads `$query.view`: it is stamped once mounted, like
  // a plain one. `043` covers the server-rendered types that write their own element: `field`,
  // `theme-toggle`, `progress`, `skeleton`, `empty-state`, `marquee` and `time-picker` (`code` and
  // `qr-code` are pinned in their own families).
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-042: a tab set bound to a page query names its type',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a products page whose tab set opens on the `view` query value
      await startServerWithSchema({
        name: 'island-host-tabs-address',
        pages: [
          {
            name: 'products',
            path: '/products',
            meta: {
              lang: 'en-US',
              title: 'Products',
              description: 'All products and the reorder list',
            },
            query: { view: { default: 'all', enum: ['all', 'reorder'] } },
            components: [
              {
                type: 'tabs',
                defaultTab: '$query.view',
                props: { 'aria-label': 'Product views' },
                panels: [
                  { id: 'all', label: 'All products' },
                  { id: 'reorder', label: 'Reorder list' },
                ],
                children: [
                  { type: 'text', element: 'p', content: 'Every product we stock.' },
                  { type: 'text', element: 'p', content: 'Products under their reorder point.' },
                ],
              },
            ],
          },
        ],
      } as never)

      // WHEN: the page opens on the reorder list
      await page.goto('/products?view=reorder')

      // THEN (control): the tab set rendered and opened on the addressed panel
      await expect(page.getByText('Products under their reorder point.')).toBeVisible()

      // THEN: exactly one element names the type `tabs`
      await expect(page.locator('[data-component-type="tabs"]')).toHaveCount(1)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-043: every server-rendered component that writes its own element names its type',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a settings page holding one of each, each in its own labelled box
      await bootPage(startServerWithSchema, '/settings', SELF_WRITTEN_COMPONENTS)

      // WHEN: the page is opened
      await page.goto('/settings')

      // THEN: inside each box, exactly one element names that box's type
      for (const type of SELF_WRITTEN_TYPES) {
        await expect(page.locator(`#box-${type}`), `the ${type} box rendered`).toHaveCount(1)
        await expect
          .soft(
            page.locator(`#box-${type} [data-component-type="${type}"]`),
            `${type} names its type`
          )
          .toHaveCount(1)
      }
    }
  )

  // ==========================================================================
  // 5. The name sits on the island host itself (044–048, DEC-211)
  //
  // Three island hosts are easy to leave unnamed, so that a structure report reading one attribute
  // finds a marker where a component stands:
  //
  // - `record-drawer` (`record-bound-drawer.tsx`, `row-expand-drawer-host.tsx`): its surface is
  //   portaled to <body> while open, so a name written on the surface alone leaves the host, the
  //   element every reader of the page sees first, unnamed in the served HTML;
  // - `auth-form` (`auth-form-renderer.tsx`, `oauth-form-renderer.tsx`): a `form` whose action is
  //   `auth`;
  // - `sidebar-drawer` (`sidebar-drawer.tsx`): the fold a `sidebar.drawer` declares, and the docs
  //   layout's navigation fold (`MARKDOWN-164`).
  //
  // The rule these pin: the element carrying `data-island` carries the type of
  // the component it stands in for, served and mounted, and it is the ONLY
  // element naming that component. The table grid is the positive control: its
  // host carries `data-island="table"` and `data-component-type="data-table"`.
  // ==========================================================================

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-044: a drawer bound to a table names its type on its island host, served, closed and opened',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a pipeline page holding the deal drawer, and one deal
      await bootPage(startServerWithSchema, '/pipeline', [dealDrawer], [DEALS_TABLE])
      await executeQuery("INSERT INTO deals (name, stage) VALUES ('Harbor renewal', 'Lead')")

      // WHEN: the served HTML is read
      const served = await servedHostTags(page, '/pipeline', 'record-drawer')

      // THEN: the drawer's one host names the type `sheet`
      expect(served).toHaveLength(1)
      expect(served[0]).toContain('data-component-type="sheet"')

      // WHEN: the page is opened and the drawer mounts, closed
      await page.goto('/pipeline')
      await waitForIslandReady(page, '[data-island="record-drawer"]')

      // THEN: the host carries the name, and nothing else names a drawer
      const host = page.locator('[data-island="record-drawer"][data-component-type="sheet"]')
      await expect(host).toHaveCount(1)
      await expect(page.locator('[data-component-type="sheet"]')).toHaveCount(1)

      // WHEN: the drawer opens on the deal by its deep link
      await page.goto('/pipeline?record=1')
      await expect(page.getByRole('dialog')).toContainText('Harbor renewal')

      // THEN: the host still carries the name, and it is still the only one
      await expect(host).toHaveCount(1)
      await expect(page.locator('[data-component-type="sheet"]')).toHaveCount(1)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-045: the drawer a grid row expands into names its type on its island host, beside the grid that does',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a deals grid whose rows expand into a record drawer, and one deal
      await bootPage(
        startServerWithSchema,
        '/deals',
        [{ type: 'table', dataSource: { table: 'deals' }, rowExpand: true }],
        [DEALS_TABLE]
      )
      await executeQuery("INSERT INTO deals (name, stage) VALUES ('Harbor renewal', 'Lead')")

      // WHEN: the page is opened
      await page.goto('/deals')
      await expect(page.getByRole('row').filter({ hasText: 'Harbor renewal' })).toBeVisible()

      // THEN (control): the grid's own island host carries its surface name
      await expect(
        page.locator('[data-island="table"][data-component-type="data-table"]')
      ).toHaveCount(1)

      // AND: the drawer's host carries `sheet`, closed
      const host = page.locator('[data-island="record-drawer"][data-component-type="sheet"]')
      await expect(host).toHaveCount(1)

      // WHEN: the reader opens the deal from its row
      await page.getByRole('row').filter({ hasText: 'Harbor renewal' }).click()
      await expect(page.getByRole('dialog').locator('input').first()).toHaveValue('Harbor renewal')

      // THEN: the host still carries it, and it is the only drawer named
      await expect(host).toHaveCount(1)
      await expect(page.locator('[data-component-type="sheet"]')).toHaveCount(1)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-046: a sign-in form names its type `form` on its island host, served and mounted',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a login page whose form signs a reader in with email and password
      await startServerWithSchema(
        loginApp({ action: { type: 'auth', method: 'login', onSuccess: { navigate: '/' } } })
      )

      // WHEN: the served HTML is read
      const served = await servedHostTags(page, '/login', 'auth-form')

      // THEN: the form's one host names the type the author wrote, `form`
      expect(served).toHaveLength(1)
      expect(served[0]).toContain('data-component-type="form"')

      // WHEN: the page is opened and the form mounts
      await page.goto('/login')
      await waitForIslandReady(page, '[data-island="auth-form"]')
      await expect(page.getByRole('textbox', { name: /email/i })).toBeVisible()

      // THEN: the host carries the name, and it is the only form named
      await expect(
        page.locator('[data-island="auth-form"][data-component-type="form"]')
      ).toHaveCount(1)
      await expect(page.locator('[data-component-type="form"]')).toHaveCount(1)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-047: a sign-in-with-Google form names its type `form` on its island host, served and mounted',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a login page whose form signs a reader in with Google
      await startServerWithSchema(
        loginApp({
          action: { type: 'auth', method: 'login', strategy: 'oauth', provider: 'google' },
        }),
        { env: GOOGLE_ENV }
      )

      // WHEN: the served HTML is read
      const served = await servedHostTags(page, '/login', 'auth-form')

      // THEN: the form's one host names the type `form`
      expect(served).toHaveLength(1)
      expect(served[0]).toContain('data-component-type="form"')

      // WHEN: the page is opened and the form mounts
      await page.goto('/login')
      await waitForIslandReady(page, '[data-island="auth-form"]')
      await expect(page.getByRole('button', { name: /google/i })).toBeVisible()

      // THEN: the host carries the name, and it is the only form named
      await expect(
        page.locator('[data-island="auth-form"][data-component-type="form"]')
      ).toHaveCount(1)
      await expect(page.locator('[data-component-type="form"]')).toHaveCount(1)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-048: the drawer a sidebar folds into names its type on its island host',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an intranet directory whose sidebar folds into a drawer below md,
      // read on a phone
      await bootPage(startServerWithSchema, '/directory', [
        foldingSidebar,
        { type: 'text', element: 'h1', content: 'Team directory' },
      ])
      await page.setViewportSize({ width: 390, height: 844 })

      // WHEN: the served HTML is read
      const served = await servedHostTags(page, '/directory', 'sidebar-drawer')

      // THEN: the fold's one host names the type `sheet`
      expect(served).toHaveLength(1)
      expect(served[0]).toContain('data-component-type="sheet"')

      // WHEN: the page is opened and the fold mounts
      await page.goto('/directory')
      await waitForIslandReady(page, '[data-island="sidebar-drawer"]')
      await expect(page.getByRole('button', { name: 'Intranet menu' })).toBeEnabled()

      // THEN (control): the sidebar is named once, and the fold sits inside the
      // sidebar's box. The box is read by its drawer root rather than by the
      // name: DEC-223 point 1 moves the name onto the navigation, which the
      // fold's body holds and which does not hold the fold.
      await expect(page.locator('[data-component-type="sidebar"]')).toHaveCount(1)
      await expect(
        page.locator('[data-sidebar-drawer] [data-island="sidebar-drawer"]')
      ).toHaveCount(1)

      // AND: the fold's host carries `sheet`, and it is the only sheet named
      await expect(
        page.locator('[data-island="sidebar-drawer"][data-component-type="sheet"]')
      ).toHaveCount(1)
      await expect(page.locator('[data-component-type="sheet"]')).toHaveCount(1)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-ISLAND-HOST-076: type: split-pane is refused at boot, naming type: resizable',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the inbox beside its message pane, declared under the type's
      // old name — assembled from pieces so no migration sweep over this file
      // rewrites the input under test
      const retiredType = ['split', 'pane'].join('-')

      // WHEN: the app boots
      const boot = bootPage(startServerWithSchema, '/inbox', [
        {
          type: retiredType,
          children: [
            { type: 'text', content: 'Inbox' },
            { type: 'text', content: 'Message' },
          ],
        },
      ])

      // THEN: the boot fails, and the message names `resizable` and says every
      // key carries over — renaming `type` is the whole migration
      await expect(boot).rejects.toThrow(
        /`split-pane` is now `resizable`, two panels with a draggable handle between them: the name shadcn\/ui gives it\./
      )
      await expect(boot).rejects.toThrow(
        /rename the `type` to `resizable` and change nothing else; every key\s+carries over unchanged/
      )
    }
  )
})
