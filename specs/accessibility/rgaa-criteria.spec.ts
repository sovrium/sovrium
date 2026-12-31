/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { emptyAppTables, expect, test } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { ServerFixtures } from '@/specs/fixtures'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the RGAA 4.1 criteria an automated scan cannot judge
 *
 * User Story: US-ACCESSIBILITY-RGAA-CRITERIA
 * Source: docs/user-stories/as-developer/accessibility/rgaa-criteria.md
 *
 * `rgaa-sweep.spec.ts` runs axe over every engine surface. axe judges what is in the markup
 * at one instant; it cannot press Tab, read what a focus ring looks like, notice that a
 * link opens a window, or tell a generic failure toast from a useful one. Each test below
 * holds one of those criteria, asserted as behaviour:
 *
 *   001–004 new-window links announce it (RGAA 13.2) 005 a `shadow-none` override does not
 *   erase the focus ring (10.7) 006 a focusable chart shows where focus is (10.7) 007 a
 *   modal dialog keeps focus inside it (7.3, 12.8) 008–009 required fields say so, in the
 *   page language (11.10) 010–011 a refused submit and a toast are announced once, usefully
 *   (11.11, 7.5) 012 an empty state does not break the heading order (9.1) 013 rows drawn
 *   as list items sit in a list (9.3) 014 a field's label names its control, a select's
 *   trigger included (11.1) 015 a board's column titles keep the heading order (9.1) 016 a
 *   form follows its page's declared language with no languages block (8.7) 019–020 the
 *   badge and a native date field show focus (10.7) 023–024 a translated new-tab link draws
 *   no visible space and keeps its name (13.2) 025–026 the skip link passes the console's
 *   sidebar and header (12.7, 9.2)
 *
 * The engine's own words come from its string catalogue
 * (`src/domain/models/app/languages/interpreter-ui-strings.ts`), so every
 * language-bearing test reads an English page and a French one.
 */

/** English and French, the two languages the engine catalogue ships. */
const BILINGUAL = {
  default: 'en',
  supported: [
    { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
    { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
  ],
} as const

/** The announcement a new-window link carries, per language. */
const NEW_WINDOW = {
  en: /\(opens in a new tab\)/,
  fr: /\(s[’']ouvre dans un nouvel onglet\)/,
} as const

/** The engine's exact new-tab words, per language. */
const NEW_TAB_NOTICE = {
  en: '(opens in a new tab)',
  fr: '(s’ouvre dans un nouvel onglet)',
} as const

/** A sentence naming a tool through a new-tab link, and a same-tab twin, both `$t:` words. */
const TRANSLATED_NEW_TAB_APP = {
  name: 'rgaa-translated-new-tab-link',
  languages: {
    ...BILINGUAL,
    translations: { en: { 'tool.name': 'Autocode' }, fr: { 'tool.name': 'Autocode' } },
  },
  components: [
    { name: 'language-switcher', type: 'language-switcher', props: { variant: 'dropdown' } },
  ],
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      meta: { title: 'Tools', description: 'The tools we used' },
      components: [
        { component: 'language-switcher' },
        {
          type: 'container',
          props: { id: 'line' },
          children: [
            { type: 'text', element: 'span', content: 'A tool called ' },
            {
              type: 'link',
              content: '$t:tool.name',
              props: {
                href: 'https://tool.example',
                target: '_blank',
                rel: 'noopener noreferrer',
                'data-testid': 'tool-link',
              },
            },
            { type: 'text', element: 'span', content: ', not to be confused with ' },
            {
              type: 'link',
              content: '$t:tool.name',
              props: { href: '/tool', 'data-testid': 'tool-twin-link' },
            },
            { type: 'text', element: 'span', content: '.' },
          ],
        },
      ],
    },
  ],
} as const

/** The visible legend that explains the asterisk, per language. */
const REQUIRED_LEGEND = {
  en: /Fields marked \* are required/,
  fr: /Les champs marqués \* sont obligatoires/,
} as const

/** The server's refusal of a value already on file, as the failure toast words it. */
const ALREADY_IN_USE = /already in use|déjà utilisée/

/** A form's generic failure toast, in either catalogue language. */
const GENERIC_FAILURE = /Submission failed\.|L['’]envoi a échoué\./

/** Elements a screen reader announces changes in. */
const LIVE_REGIONS = '[role="status"], [role="alert"], [aria-live]:not([aria-live="off"])'

// ============================================================================
// Shared apps
// ============================================================================

/** A bakery site with an external link and an internal one, in two languages. */
const LINKS_APP = {
  name: 'rgaa-new-window-links',
  languages: BILINGUAL,
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      meta: { title: 'Maison Arden', description: 'Bakery in Lyon' },
      components: [
        { type: 'text', element: 'h1', content: 'Maison Arden' },
        {
          type: 'link',
          content: 'Our suppliers',
          props: {
            href: 'https://suppliers.example.org',
            target: '_blank',
            'data-testid': 'suppliers-link',
          },
        },
        {
          type: 'link',
          content: 'Opening hours',
          props: { href: '/hours', 'data-testid': 'hours-link' },
        },
      ],
    },
  ],
} as const

/** The dev-mode notice, as a hosted demo sets it. */
const DEMO_ENV = {
  SOVRIUM_DEV_MODE: 'on',
  SOVRIUM_DEV_NAME: 'Bakery',
  SOVRIUM_DEV_URL: 'https://sovrium.com/apps/bakery',
  SOVRIUM_DEV_EMAIL: 'demo@example.com',
  SOVRIUM_DEV_PASSWORD: 'demo',
} as const

/** A docs collection whose articles link to the source and the issue tracker. */
const DOCS_APP = {
  name: 'rgaa-docs-contribution',
  languages: BILINGUAL,
  pages: [
    {
      id: '1',
      name: 'docs',
      path: '/docs/:path*',
      components: [],
      contentDir: {
        directory: 'specs/fixtures/content/docs-chrome',
        slugFrom: 'filepath' as const,
        sort: { field: 'order', direction: 'asc' as const },
        nav: { enabled: true, groupBy: 'section', labelFrom: 'title' },
        editUrl: 'https://github.com/acme/handbook/edit/main/docs/{lang}/{slug}.md',
        issueUrl: 'https://github.com/acme/handbook/issues/new?title=Docs:%20{slug}',
      },
      markdown: { layout: 'docs' as const },
    },
  ],
} as const

/** The console's administrator, seeded at boot. */
const CONSOLE_ADMIN = {
  email: 'rgaa-console@example.com',
  password: 'RgaaConsole-Pass-2026',
  name: 'Console Admin',
} as const

/** An operator app the console mounts onto. */
const CONSOLE_APP = {
  name: 'rgaa-console-criteria',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' as const }] }],
} as const

/** A sales page with a bar chart over two quarters. */
const CHART_APP = {
  name: 'rgaa-chart-focus',
  tables: [
    {
      id: 3,
      name: 'quarterly_sales',
      fields: [
        { name: 'quarter', type: 'single-line-text' as const },
        { name: 'revenue', type: 'number' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: '1',
      name: 'sales',
      path: '/',
      components: [
        { type: 'text', element: 'h1', content: 'Quarterly sales' },
        {
          type: 'chart',
          dataSource: { table: 'quarterly_sales' },
          chartType: 'bar',
          xAxis: { field: 'quarter' },
          series: [{ field: 'revenue', label: 'Revenue', color: '#1d4ed8' }],
        },
      ],
    },
  ],
} as const

/** Clients, where an email already on file is refused. */
const CLIENTS_TABLE = {
  id: 1,
  name: 'clients',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
    { id: 2, name: 'email', type: 'email' as const, required: true, unique: true },
  ],
  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
}

/** The new-client form, hosted inline on a page and inside a dialog. */
const NEW_CLIENT_FORM = {
  id: 1,
  name: 'new-client',
  title: 'New client',
  submitTo: { table: 'clients' },
  display: { submitLabel: 'Save client' },
  fields: [
    { kind: 'table-field' as const, column: 'name', label: 'Full name', required: true },
    { kind: 'table-field' as const, column: 'email', label: 'Email', required: true },
  ],
  onSuccess: { type: 'toast' as const, message: 'Client saved' },
}

/** A clients page carrying the form inline, in two languages. */
const INLINE_FORM_APP = {
  name: 'rgaa-required-fields',
  languages: BILINGUAL,
  tables: [CLIENTS_TABLE],
  forms: [NEW_CLIENT_FORM],
  pages: [
    {
      id: '1',
      name: 'clients',
      path: '/clients',
      meta: { title: 'Clients', description: 'Add a client' },
      components: [
        { type: 'text', element: 'h1', content: 'Clients' },
        { type: 'form', formRef: 'new-client' },
      ],
    },
  ],
}

/** A clients page whose "New client" button opens the form in a modal dialog. */
const DIALOG_APP = {
  name: 'rgaa-modal-dialog',
  tables: [CLIENTS_TABLE],
  forms: [NEW_CLIENT_FORM],
  pages: [
    {
      id: '1',
      name: 'clients',
      path: '/clients',
      meta: { title: 'Clients', description: 'Every client' },
      components: [
        { type: 'text', element: 'h1', content: 'Clients' },
        {
          type: 'button',
          props: {
            id: 'open-new-client',
            label: 'New client',
            interactions: { click: { modal: 'new-client-dialog' } },
          },
        },
        {
          type: 'dialog',
          props: {
            id: 'new-client-dialog',
            title: 'New client',
            description: 'An email already on file is refused.',
          },
          formRef: 'new-client',
        },
        { type: 'link', content: 'Export clients', props: { href: '/clients/export' } },
      ],
    },
  ],
}

/** A sign-in page with the email-and-password form, in two languages. */
const SIGN_IN_APP = {
  name: 'rgaa-sign-in-required',
  languages: BILINGUAL,
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  pages: [
    {
      id: '1',
      name: 'sign-in',
      path: '/sign-in',
      meta: { title: 'Sign in', description: 'Sign in to Maison Arden' },
      components: [
        { type: 'text', element: 'h1', content: 'Sign in' },
        { type: 'form', action: { type: 'auth', method: 'login', strategy: 'email' } },
      ],
    },
  ],
} as const

/** A client file whose invoices section is empty. */
const EMPTY_STATE_APP = {
  name: 'rgaa-empty-heading',
  pages: [
    {
      id: '1',
      name: 'client-file',
      path: '/',
      components: [
        { type: 'text', element: 'h1', content: 'Helios Bakery' },
        {
          type: 'empty',
          emptyTitle: 'No invoices yet',
          emptyDescription: 'Invoices you send to this client will be listed here.',
        },
        { type: 'text', element: 'h2', content: 'Contacts' },
        { type: 'text', element: 'p', content: 'Aisha Nwosu, head baker' },
      ],
    },
  ],
} as const

/** A settings page whose two fields label controls the author gave no id. */
const FIELD_LABEL_APP = {
  name: 'rgaa-field-labels',
  pages: [
    {
      id: '1',
      name: 'settings',
      path: '/',
      meta: { title: 'Settings', description: 'Workspace settings' },
      components: [
        { type: 'text', element: 'h1', content: 'Workspace settings' },
        {
          type: 'field',
          fieldLabel: 'Status',
          children: [
            {
              type: 'select',
              options: [
                { label: 'Active', value: 'active' },
                { label: 'Paused', value: 'paused' },
              ],
              props: { name: 'status' },
            },
          ],
        },
        {
          type: 'field',
          fieldLabel: 'Role',
          children: [{ type: 'input', props: { name: 'role', value: 'Analyst' } }],
        },
        {
          type: 'field',
          fieldLabel: 'Priority',
          children: [
            {
              // A layout wrapper around the control, as a design-kit specimen draws it
              type: 'container',
              element: 'div',
              props: { className: 'contents' },
              children: [
                {
                  type: 'select',
                  options: [
                    { label: 'High', value: 'high' },
                    { label: 'Low', value: 'low' },
                  ],
                  props: { name: 'priority' },
                },
              ],
            },
          ],
        },
        // Two fields with one label and no name, and one whose label has no ASCII letter
        { type: 'field', fieldLabel: 'Prénom', children: [{ type: 'input' }] },
        { type: 'field', fieldLabel: 'Prénom', children: [{ type: 'input' }] },
        { type: 'field', fieldLabel: '名前', children: [{ type: 'input' }] },
        {
          type: 'field',
          fieldLabel: 'Starts after',
          children: [{ type: 'date-picker', props: { name: 'starts-after' } }],
        },
        {
          type: 'field',
          fieldLabel: 'Owner',
          children: [
            {
              type: 'combobox',
              options: [
                { label: 'Aisha Nwosu', value: 'aisha' },
                { label: 'Tomás Ruiz', value: 'tomas' },
              ],
              props: { name: 'owner' },
            },
          ],
        },
      ],
    },
  ],
} as const

/** A task board under its page heading, each card titled with an h3. */
const BOARD_APP = {
  name: 'rgaa-board-headings',
  tables: [
    {
      id: 4,
      name: 'tasks',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'stage',
          type: 'single-select' as const,
          options: ['Backlog', 'Done'],
          default: 'Backlog',
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: '1',
      name: 'board',
      path: '/',
      meta: { title: 'Board', description: 'Task board' },
      components: [
        { type: 'text', element: 'h1', content: 'Task board' },
        {
          type: 'kanban',
          dataSource: { table: 'tasks' },
          kanbanGroupBy: { field: 'stage' },
          card: { children: [{ type: 'text', element: 'h3', content: '$record.title' }] },
        },
      ],
    },
  ],
} as const

/** A French page, declared by its `meta.lang` alone, carrying the clients form. */
const META_LANG_FORM_APP = {
  name: 'rgaa-form-page-language',
  tables: [CLIENTS_TABLE],
  forms: [NEW_CLIENT_FORM],
  pages: [
    {
      id: '1',
      name: 'clients',
      path: '/clients',
      meta: { lang: 'fr-FR', title: 'Clients', description: 'Ajouter un client' },
      components: [
        { type: 'text', element: 'h1', content: 'Clients' },
        { type: 'form', formRef: 'new-client' },
      ],
    },
  ],
}

/** A task page whose assignee is picked in a searchable combobox inside a field. */
const COMBOBOX_FIELD_APP = {
  name: 'rgaa-combobox-field-label',
  pages: [
    {
      id: '1',
      name: 'task',
      path: '/',
      meta: { title: 'New task', description: 'Create a task' },
      components: [
        { type: 'text', element: 'h1', content: 'New task' },
        {
          type: 'field',
          fieldLabel: 'Assignee',
          children: [
            {
              type: 'combobox',
              searchPlaceholder: 'Search people...',
              options: [
                { label: 'Aisha Nwosu', value: 'aisha' },
                { label: 'Tomás Ruiz', value: 'tomas' },
              ],
              props: { name: 'assignee' },
            },
          ],
        },
      ],
    },
  ],
} as const

/** A price-list page with two buttons that open an address in a new tab, in two languages. */
const NEW_TAB_BUTTONS_APP = {
  name: 'rgaa-new-tab-buttons',
  languages: BILINGUAL,
  pages: [
    {
      id: '1',
      name: 'prices',
      path: '/',
      meta: { title: 'Price list', description: 'Our prices' },
      components: [
        { type: 'text', element: 'h1', content: 'Price list' },
        {
          type: 'button',
          content: 'Download the price list',
          props: { 'data-testid': 'open-url-button' },
          interactions: {
            click: { openUrl: 'https://prices.example.org/2026.pdf', openInNewTab: true },
          },
        },
        {
          type: 'button',
          content: 'Read the delivery terms',
          props: { 'data-testid': 'navigate-button' },
          action: { type: 'navigate', path: '/terms', openInNewTab: true },
        },
        {
          type: 'button',
          content: 'Contact us',
          props: { 'data-testid': 'same-tab-button' },
          interactions: { click: { navigate: '/contact' } },
        },
      ],
    },
  ],
} as const

/**
 * A help page showing the Sovrium badge in its footer placement, on a flat
 * design whose small elevation is `none` (as the automation-recipes template
 * declares it): the badge's own `shadow-sm` then resolves to `none`.
 */
const FOOTER_BADGE_APP = {
  name: 'rgaa-badge-focus',
  badge: { placement: 'footer' as const },
  design: { elevation: { none: 'none', sm: 'none' } },
  pages: [
    {
      id: '1',
      name: 'help',
      path: '/',
      meta: { title: 'Help', description: 'Help centre' },
      components: [{ type: 'text', element: 'h1', content: 'Help centre' }],
    },
  ],
} as const

/** A notice form, placed on a page, whose reading deadline is a native date field. */
const DATE_FIELD_APP = {
  name: 'rgaa-date-focus',
  tables: [
    {
      id: 5,
      name: 'notices',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'must_read_by', type: 'date' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'notice',
      title: 'Publish a notice',
      submitTo: { table: 'notices' },
      fields: [
        { kind: 'table-field' as const, column: 'title', label: 'Title' },
        { kind: 'table-field' as const, column: 'must_read_by', label: 'Read by' },
      ],
    },
  ],
  pages: [
    {
      id: '1',
      name: 'publish',
      path: '/publish',
      meta: { title: 'Publish', description: 'Publish a notice' },
      components: [
        { type: 'text', element: 'h1', content: 'Publish a notice' },
        { type: 'form', formRef: 'notice' },
      ],
    },
  ],
} as const

/**
 * A bakery page whose sections are landmarks only when named, closed by its own
 * footer, with the Sovrium badge placed as a footer line after it.
 */
const LANDMARKS_APP = {
  name: 'rgaa-landmarks',
  badge: { placement: 'footer' as const },
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      meta: { title: 'Maison Arden', description: 'Bakery in Lyon' },
      components: [
        {
          type: 'container',
          element: 'section',
          props: { className: 'p-8', 'data-testid': 'hero-section' },
          children: [{ type: 'text', element: 'h1', content: 'Maison Arden' }],
        },
        {
          type: 'container',
          element: 'section',
          props: { 'aria-label': 'Opening hours', 'data-testid': 'hours-section' },
          children: [{ type: 'text', element: 'p', content: 'Open Tuesday to Sunday, 7am to 7pm' }],
        },
        {
          type: 'container',
          element: 'footer',
          props: { 'data-testid': 'site-footer' },
          children: [{ type: 'text', element: 'p', content: '12 rue des Remparts Volants, Lyon' }],
        },
      ],
    },
  ],
} as const

// ============================================================================
// Helpers
// ============================================================================

/**
 * Whether the focused element draws something a sighted keyboard user can see:
 * an outline with a style and a width, or a box-shadow layer that is neither
 * transparent nor zero-sized. A `box-shadow` of transparent layers is not
 * `none` but shows nothing, which is exactly what a ring wiped by
 * `shadow-none` leaves behind.
 */
async function readFocusIndicator(locator: Locator): Promise<{
  readonly visible: boolean
  readonly outline: string
  readonly boxShadow: string
}> {
  return locator.evaluate((el) => {
    const style = getComputedStyle(el)
    const outlineDrawn = style.outlineStyle !== 'none' && Number.parseFloat(style.outlineWidth) > 0
    const layers = style.boxShadow === 'none' ? [] : style.boxShadow.split(/,(?![^(]*\))/)
    const ringDrawn = layers.some((layer) => {
      const transparent =
        /rgba\([^)]*,\s*0\)|transparent|\/\s*0\)/.test(layer) || /rgba\(0, 0, 0, 0\)/.test(layer)
      const lengths = (layer.match(/-?[\d.]+px/g) ?? []).map((v) => Number.parseFloat(v))
      const blurOrSpread = lengths.slice(2).some((v) => v > 0)
      return !transparent && blurOrSpread
    })
    return {
      visible: outlineDrawn || ringDrawn,
      outline: `${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor}`,
      boxShadow: style.boxShadow,
    }
  })
}

/**
 * Assert the focused element shows a focus indicator, naming what it painted when not.
 * A focus ring may transition in (shadcn's `transition-all` fades it over 150 ms), so
 * the reading is retried until it settles rather than taken once at the first frame.
 */
async function expectFocusIndicator(locator: Locator, what: string): Promise<void> {
  await expect(async () => {
    const indicator = await readFocusIndicator(locator)
    expect(
      indicator.visible,
      `${what} shows no focus indicator: outline ${indicator.outline}, box-shadow ${indicator.boxShadow}`
    ).toBe(true)
  }).toPass({ timeout: 2000 })
}

/** Whether the element that has focus sits inside `selector`. */
function focusIsInside(page: Page, selector: string): Promise<boolean> {
  return page.evaluate((sel) => document.activeElement?.closest(sel) !== null, selector)
}

/**
 * Start recording every live region that ever holds `pattern`, before the
 * action that may announce it. A toast can come and go between two polls, so
 * the record is kept by a MutationObserver in the page. Regions inside
 * `outside` (a form's own field errors, when the toast is what is measured)
 * are left out.
 */
async function recordAnnouncements(page: Page, pattern: RegExp, outside?: string): Promise<void> {
  await page.evaluate(
    ({ source, flags, selector, exclude }) => {
      const matcher = new RegExp(source, flags)
      const seen = new Set<Element>()
      const scan = (): void => {
        for (const region of document.querySelectorAll(selector)) {
          if (exclude !== undefined && region.closest(exclude) !== null) continue
          if (matcher.test(region.textContent ?? '')) seen.add(region)
        }
      }
      new MutationObserver(scan).observe(document.body, {
        childList: true,
        subtree: true,
        characterData: true,
      })
      ;(window as unknown as { __rgaaAnnouncements: () => number }).__rgaaAnnouncements = () =>
        seen.size
    },
    { source: pattern.source, flags: pattern.flags, selector: LIVE_REGIONS, exclude: outside }
  )
}

/** How many distinct live regions have held the recorded text so far. */
function announcementCount(page: Page): Promise<number> {
  return page.evaluate(() =>
    (window as unknown as { __rgaaAnnouncements: () => number }).__rgaaAnnouncements()
  )
}

/** Every heading level on the page, in document order (native and ARIA headings). */
function headingLevels(page: Page): Promise<readonly number[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll('h1, h2, h3, h4, h5, h6, [role="heading"]')]
      .filter((el) => (el as HTMLElement).offsetParent !== null)
      .map((el) =>
        el.getAttribute('role') === 'heading'
          ? Number(el.getAttribute('aria-level') ?? 2)
          : Number(el.tagName.slice(1))
      )
  )
}

// ============================================================================
// Criterion bodies — shared by each @spec and its @regression step
// ============================================================================

type Boot = ServerFixtures['startServerWithSchema']

async function expectBadgeAndDevNoticeAnnounceNewWindow(page: Page, boot: Boot): Promise<void> {
  // GIVEN: an app showing the Sovrium badge, on an instance in dev mode.
  // Spawned for this boot alone: the dev-mode env is read once, when the engine's
  // modules load, so an in-process boot would pin the notice on (or off) for
  // every later in-process file of the same worker.
  await boot({ ...LINKS_APP, badge: true }, { env: DEMO_ENV, mode: 'spawn' })

  for (const lang of ['en', 'fr'] as const) {
    // WHEN: a visitor reads the page in English, then in French
    await page.goto(`/${lang}/`)
    await expect(page.locator('html')).toHaveAttribute('lang', new RegExp(`^${lang}`))

    // THEN: the badge and the notice's link both open a new window, and say so
    const badge = page.getByTestId('sovrium-badge')
    await expect(badge).toHaveAttribute('target', '_blank')
    await expect(badge).toHaveAccessibleName(NEW_WINDOW[lang])
    const cta = page.getByTestId('dev-notice-cta')
    await expect(cta).toHaveAttribute('target', '_blank')
    await expect(cta).toHaveAccessibleName(NEW_WINDOW[lang])
  }
}

async function expectConfigLinkAnnouncesNewWindow(page: Page, boot: Boot): Promise<void> {
  // GIVEN: a page with a link that opens in a new tab and one that does not
  await boot(LINKS_APP)

  for (const lang of ['en', 'fr'] as const) {
    // WHEN: a visitor reads the page in English, then in French
    await page.goto(`/${lang}/`)

    // THEN: the new-tab link keeps its words and adds the announcement
    const external = page.getByTestId('suppliers-link')
    await expect(external).toHaveAccessibleName(/^Our suppliers/)
    await expect(external).toHaveAccessibleName(NEW_WINDOW[lang])

    // AND: the same-window link announces nothing extra
    await expect(page.getByTestId('hours-link')).toHaveAccessibleName('Opening hours')
  }
}

/**
 * A sighted reader sees the link and nothing else. Its twin holds the same words
 * in the same sentence and opens in the same tab, so any difference in width is
 * something the new-tab link draws beyond its words.
 */
async function expectNewTabLinkKeepsItsWidth(page: Page): Promise<void> {
  const widthOf = (testId: string) =>
    page.getByTestId(testId).evaluate((element) => element.getBoundingClientRect().width)
  expect(await widthOf('tool-link')).toBe(await widthOf('tool-twin-link'))
}

/**
 * The notice's own text starts with its space. An assistive technology that reads
 * the hidden span inline has no other separator, and the accessible name computed
 * by Chromium cannot show the difference: it spaces an absolutely positioned child
 * apart whether or not the span carries one.
 */
async function expectNoticeCarriesItsOwnSpace(page: Page, words: string): Promise<void> {
  await expect
    .poll(() =>
      page
        .getByTestId('tool-link')
        .locator('[data-new-tab-notice]')
        .evaluate((el) => el.textContent)
    )
    .toBe(` ${words}`)
}

async function expectDocsContributionLinksAnnounceNewWindow(page: Page, boot: Boot): Promise<void> {
  // GIVEN: a docs collection whose articles link to their source and the issue tracker
  await boot(DOCS_APP)

  for (const lang of ['en', 'fr'] as const) {
    // WHEN: an article is read in English, then in French
    await page.goto(`/${lang}/docs/getting-started`)
    const footer = page.locator('[data-component="docs-contribution-footer"]')
    await expect(footer).toBeVisible()

    // THEN: both contribution links open a new window and say so
    const links = footer.getByRole('link')
    await expect(links).toHaveCount(2)
    for (const link of await links.all()) {
      await expect(link).toHaveAttribute('target', '_blank')
      await expect(link).toHaveAccessibleName(NEW_WINDOW[lang])
    }
  }
}

/** Open a console page signed in, once the sidebar and the page heading are drawn. */
async function openConsolePage(
  page: Page,
  boot: Boot,
  signIn: (credentials: { email: string; password: string }) => Promise<unknown>,
  path: string
): Promise<void> {
  await boot(CONSOLE_APP, { adminBootstrap: CONSOLE_ADMIN })
  await signIn({ email: CONSOLE_ADMIN.email, password: CONSOLE_ADMIN.password })
  await page.goto(path)
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
}

async function expectConsoleSkipLinkPassesChrome(
  page: Page,
  startServerWithSchema: Boot,
  signIn: (credentials: { email: string; password: string }) => Promise<unknown>
): Promise<void> {
  // GIVEN: the users page of the console, its administrator signed in
  await openConsolePage(page, startServerWithSchema, signIn, '/_admin/users')

  // This holds that the skip link lands in the main content, not in the sidebar
  // or the header. It does not hold that focus survives the moment a block's
  // script takes over from what the server drew, so it waits for the tab strip
  // to be live before it presses a key.
  await expect(
    page.locator('#main-content [data-island="tabs"][data-island-ready="true"]').first()
  ).toBeVisible()

  // WHEN: a keyboard user activates the skip link and presses Tab once
  await page.keyboard.press('Tab')
  const skipLink = page.locator('a[href="#main-content"]')
  await expect(skipLink).toBeFocused()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Tab')

  // THEN: focus sits on a control of the page content, past the chrome
  const landing = await page.evaluate(() => {
    const focused = document.activeElement
    return {
      tag: focused?.tagName ?? null,
      inSidebar:
        focused?.closest('nav, aside, [data-sidebar], [data-component-type="sidebar"]') !== null,
      inHeader: focused?.closest('header') !== null,
      onBody: focused === document.body,
    }
  })
  expect(landing.onBody, 'focus must land on a control, not fall back to the body').toBe(false)
  expect(landing.inSidebar, 'the next Tab must not reach the sidebar').toBe(false)
  expect(landing.inHeader, 'the next Tab must not reach the page header').toBe(false)
}

async function expectConsoleMainHoldsNoNavigation(
  page: Page,
  startServerWithSchema: Boot,
  signIn: (credentials: { email: string; password: string }) => Promise<unknown>
): Promise<void> {
  // Three pages stand for the three shapes of the shell: the overview, a
  // list, and a page bound to one record.
  await openConsolePage(page, startServerWithSchema, signIn, '/_admin')

  for (const path of ['/_admin', '/_admin/users', '/_admin/profile']) {
    // GIVEN: a console page
    await page.goto(path)
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()

    // WHEN: its landmarks are read
    const landmarks = await page.evaluate(() => {
      const main = document.querySelector('main')
      const target = document.getElementById('main-content')
      const heading = document.querySelector('h1')
      return {
        mains: document.querySelectorAll('main, [role="main"]').length,
        navsInMain: main?.querySelectorAll('nav, [role="navigation"]').length ?? -1,
        navsOnPage: document.querySelectorAll('nav, [role="navigation"]').length,
        targetPrecedesHeading:
          target !== null &&
          heading !== null &&
          (target === heading.closest('#main-content') ||
            (target.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0),
      }
    })

    // THEN: one main, holding none of the page's navigation
    expect(landmarks.mains, `${path}: exactly one main landmark`).toBe(1)
    expect(landmarks.navsOnPage, `${path}: the sidebar is drawn`).toBeGreaterThan(0)
    expect(landmarks.navsInMain, `${path}: no nav inside main`).toBe(0)

    // AND: the skip link lands ahead of the heading it promises
    expect(landmarks.targetPrecedesHeading, `${path}: skip target before h1`).toBe(true)
  }
}

async function expectConsoleApiLinkAnnouncesNewWindow(
  page: Page,
  boot: Boot,
  signIn: (credentials: { email: string; password: string }) => Promise<unknown>
): Promise<void> {
  // GIVEN: the operator console, its administrator signed in
  await boot(CONSOLE_APP, { adminBootstrap: CONSOLE_ADMIN })
  await signIn({ email: CONSOLE_ADMIN.email, password: CONSOLE_ADMIN.password })

  // WHEN: the administrator opens the API page
  await page.goto('/_admin/api')

  // THEN: the link to the interactive reference opens a new window and says so
  const reference = page.getByTestId('api-docs-scalar-link')
  await expect(reference).toHaveAttribute('target', '_blank')
  await expect(reference).toHaveAccessibleName(NEW_WINDOW.en)
}

async function expectShadowNoneKeepsFocusRing(
  page: Page,
  boot: Boot,
  signIn: (credentials: { email: string; password: string }) => Promise<unknown>
): Promise<void> {
  // GIVEN: the console's search trigger, which carries `shadow-none` beside its focus ring
  await boot(CONSOLE_APP, { adminBootstrap: CONSOLE_ADMIN })
  await signIn({ email: CONSOLE_ADMIN.email, password: CONSOLE_ADMIN.password })
  await page.goto('/_admin')
  const trigger = page.locator('[data-testid="chrome-end"] [data-command-palette-trigger]')
  await expect(trigger).toHaveCount(1)

  // WHEN: a keyboard user moves focus onto it
  await page.keyboard.press('Tab')
  await trigger.focus()
  expect(await trigger.evaluate((el) => el.matches(':focus-visible'))).toBe(true)

  // THEN: the focus ring is drawn
  await expectFocusIndicator(trigger, 'the console search trigger')
}

async function expectChartShowsFocus(
  page: Page,
  boot: Boot,
  executeQuery: (sql: string) => Promise<unknown>
): Promise<void> {
  // GIVEN: a page with a bar chart over two quarters
  await boot(CHART_APP)
  await executeQuery(
    "INSERT INTO quarterly_sales (quarter, revenue) VALUES ('Q1', 5000), ('Q2', 7000)"
  )
  await page.goto('/')
  await expect(page.locator('[data-component="chart"] svg').first()).toBeVisible()

  // WHEN: a keyboard user tabs through the page
  const focusedInChart: string[] = []
  for (let press = 0; press < 8; press += 1) {
    await page.keyboard.press('Tab')
    if (!(await focusIsInside(page, '[data-component="chart"]'))) continue
    const focused = page.locator(':focus')
    focusedInChart.push(await focused.evaluate((el) => el.tagName.toLowerCase()))

    // THEN: every part of the chart that takes focus shows that it has it
    await expectFocusIndicator(focused, `the focused chart part <${focusedInChart.at(-1)}>`)
  }
  expect(focusedInChart.length, 'the chart offers at least one keyboard stop').toBeGreaterThan(0)
}

async function expectModalDialogKeepsFocus(page: Page, boot: Boot): Promise<void> {
  // GIVEN: a clients page whose "New client" button opens a modal dialog
  await boot(DIALOG_APP)
  await page.goto('/clients')
  const trigger = page.locator('#open-new-client')

  // WHEN: the reader opens the dialog
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: 'New client' })
  await expect(dialog).toBeVisible()
  expect(await focusIsInside(page, '[role="dialog"]'), 'focus moves into the dialog').toBe(true)

  // THEN: twenty presses of Tab never take focus outside it
  for (let press = 1; press <= 20; press += 1) {
    await page.keyboard.press('Tab')
    const inside = await focusIsInside(page, '[role="dialog"]')
    const where = await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 80))
    expect(inside, `Tab ${press} moved focus outside the dialog, to ${where}`).toBe(true)
  }

  // AND: the page behind is declared out of reach to assistive technology
  const isolated = await dialog.evaluate((el) => {
    const main = document.querySelector('main')
    return (
      el.getAttribute('aria-modal') === 'true' ||
      (main !== null && main.closest('[inert], [aria-hidden="true"]') !== null)
    )
  })
  expect(isolated, 'the dialog is aria-modal, or the page behind it is inert').toBe(true)

  // WHEN: the reader presses Escape
  await page.keyboard.press('Escape')

  // THEN: the dialog closes and focus returns to the button that opened it
  await expect(dialog).toBeHidden()
  await expect(trigger).toBeFocused()
}

async function expectRequiredFieldsExplained(page: Page, boot: Boot): Promise<void> {
  // GIVEN: a form with two required fields, on a page in two languages
  await boot(INLINE_FORM_APP)

  for (const lang of ['en', 'fr'] as const) {
    // WHEN: the form is read in English, then in French
    await page.goto(`/${lang}/clients`)
    const form = page.locator('main form').first()
    await expect(form).toBeVisible()

    // THEN: each required control tells assistive technology it is required
    for (const name of ['name', 'email']) {
      const control = form.locator(`[name="${name}"]`)
      const required = await control.evaluate(
        (el) => (el as HTMLInputElement).required || el.getAttribute('aria-required') === 'true'
      )
      expect(required, `the ${name} control is exposed as required`).toBe(true)
    }

    // AND: a visible legend in the page language explains the asterisk
    await expect(form.getByText(REQUIRED_LEGEND[lang])).toBeVisible()
  }
}

async function expectSignInFieldsRequired(page: Page, boot: Boot): Promise<void> {
  // GIVEN: a sign-in page with the email-and-password form
  await boot(SIGN_IN_APP)

  for (const lang of ['en', 'fr'] as const) {
    // WHEN: the sign-in form is read in English, then in French
    await page.goto(`/${lang}/sign-in`)
    const form = page.locator('main form').first()
    await expect(form.locator('input[name="email"]')).toBeVisible()

    // THEN: the email and password controls are exposed as required
    for (const name of ['email', 'password']) {
      const required = await form
        .locator(`input[name="${name}"]`)
        .evaluate(
          (el) => (el as HTMLInputElement).required || el.getAttribute('aria-required') === 'true'
        )
      expect(required, `the sign-in ${name} control is exposed as required`).toBe(true)
    }
  }
}

async function expectEmptySubmitShowsOnlyFieldErrors(page: Page, boot: Boot): Promise<void> {
  // GIVEN: the French clients form, untouched
  await boot(INLINE_FORM_APP)
  await page.goto('/fr/clients')
  const form = page.locator('main form').first()
  await recordAnnouncements(page, GENERIC_FAILURE)

  // WHEN: the reader submits it empty
  await form.locator('button[type="submit"]').click()

  // THEN: each empty required field is marked in error
  await expect(form.locator('[name="name"]')).toHaveAttribute('aria-invalid', 'true')
  await expect(form.locator('[name="email"]')).toHaveAttribute('aria-invalid', 'true')

  // AND: no generic "submission failed" message is announced over them
  await page.waitForTimeout(1500)
  expect(
    await announcementCount(page),
    'a validation refusal announces a generic failure message'
  ).toBe(0)
}

async function expectFailureToastAnnouncedOnce(
  page: Page,
  boot: Boot,
  executeQuery: (sql: string) => Promise<unknown>
): Promise<void> {
  // GIVEN: the clients form, with Aisha Nwosu already on file
  await boot(INLINE_FORM_APP)
  await executeQuery(
    "INSERT INTO clients (name, email) VALUES ('Aisha Nwosu', 'aisha.nwosu@helios.example')"
  )
  await page.goto('/en/clients')
  const form = page.locator('main form').first()
  // The field's own error line is the form's business; the toast is measured.
  await recordAnnouncements(page, ALREADY_IN_USE, 'form')

  // WHEN: the reader submits a second client with the same email, which the server refuses
  await form.locator('[name="name"]').fill('Aisha N.')
  await form.locator('[name="email"]').fill('aisha.nwosu@helios.example')
  await form.locator('button[type="submit"]').click()

  // THEN: the refusal shows as a toast, announced through exactly one live region
  await expect(page.getByRole('button', { name: 'Dismiss' })).toBeVisible()
  await expect.poll(() => announcementCount(page), { timeout: 5000 }).toBeGreaterThan(0)
  expect(await announcementCount(page), 'live regions that announced the toast').toBe(1)
}

async function expectEmptyStateKeepsHeadingOrder(page: Page, boot: Boot): Promise<void> {
  // GIVEN: a client file whose invoices section is empty, between its h1 and an h2
  await boot(EMPTY_STATE_APP)

  // WHEN: the page is read
  await page.goto('/')
  await expect(page.getByText('No invoices yet')).toBeVisible()

  // THEN: the empty state's title is text, not a heading
  await expect(page.getByRole('heading', { name: 'No invoices yet' })).toHaveCount(0)

  // AND: the headings never skip a level
  const levels = await headingLevels(page)
  const skips = levels.filter((level, index) => index > 0 && level > (levels[index - 1] ?? 0) + 1)
  expect(skips, `heading levels in order: ${levels.join(' → ')}`).toEqual([])
}

async function expectRowsSitInAList(
  page: Page,
  boot: Boot,
  signIn: (credentials: { email: string; password: string }) => Promise<unknown>
): Promise<void> {
  // GIVEN: the console's design system, whose swatches are rows read from the engine
  await boot(CONSOLE_APP, { adminBootstrap: CONSOLE_ADMIN })
  await signIn({ email: CONSOLE_ADMIN.email, password: CONSOLE_ADMIN.password })

  // WHEN: the administrator opens the foundations page
  await page.goto('/_admin/design-system/foundations')
  const swatches = page.getByTestId('design-system-swatches')
  await expect(swatches.locator('li').first()).toBeAttached()

  // THEN: every list item on the page sits in a list
  const orphans = await page.evaluate(
    () =>
      [...document.querySelectorAll('li')].filter(
        (item) => item.parentElement?.closest('ul, ol, menu, [role="list"]') !== item.parentElement
      ).length
  )
  expect(orphans, 'list items whose parent is not a list').toBe(0)
}

async function expectFieldLabelNamesItsControl(page: Page, boot: Boot): Promise<void> {
  // GIVEN: three fields whose controls carry no id of their own, one wrapped in a container
  await boot(FIELD_LABEL_APP)

  // WHEN: the page is read
  await page.goto('/')

  // THEN: the select's trigger and the input are named by their field's label
  await expect(page.getByRole('combobox', { name: 'Status' })).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'Role' })).toBeVisible()

  // AND: a control inside a layout wrapper is named too, not the wrapper
  await expect(page.getByRole('combobox', { name: 'Priority' })).toBeVisible()

  // AND: same-label fields each name their own control
  await expect(page.getByRole('textbox', { name: 'Prénom' })).toHaveCount(2)
  await expect(page.getByRole('textbox', { name: '名前' })).toHaveCount(1)

  // AND: once every island has hydrated, no id names two elements (RGAA 8.2)
  await waitForIslandReady(page, '[data-island="date-picker"]')
  await waitForIslandReady(page, '[data-island="combobox"]')
  const duplicated = await page.evaluate(() => {
    const ids = [...document.querySelectorAll('[id]')].map((el) => el.id)
    return ids.filter((id, index) => ids.indexOf(id) !== index)
  })
  expect(duplicated, 'ids carried by more than one element').toEqual([])
}

async function expectBoardKeepsHeadingOrder(
  page: Page,
  boot: Boot,
  executeQuery: (sql: string) => Promise<unknown>
): Promise<void> {
  // GIVEN: a board under the page's h1, its cards titled with an h3
  await boot(BOARD_APP)
  await executeQuery(
    "INSERT INTO tasks (title, stage) VALUES ('Order flour', 'Backlog'), ('Bake bread', 'Done')"
  )

  // WHEN: the board is read
  await page.goto('/')
  await expect(page.getByText('Order flour')).toBeVisible()

  // THEN: the column titles are headings, and no level is skipped
  await expect(page.getByRole('heading', { name: 'Backlog' })).toBeVisible()
  const levels = await headingLevels(page)
  const skips = levels.filter((level, index) => index > 0 && level > (levels[index - 1] ?? 0) + 1)
  expect(skips, `heading levels in order: ${levels.join(' → ')}`).toEqual([])
}

async function expectFormFollowsPageLanguage(page: Page, boot: Boot): Promise<void> {
  // GIVEN: a page declared French by its meta.lang alone, carrying the clients form
  await boot(META_LANG_FORM_APP)
  await page.goto('/clients')
  await expect(page.locator('html')).toHaveAttribute('lang', /^fr/)
  const form = page.locator('main form').first()

  // THEN: the form's own words are French
  await expect(form.getByText(REQUIRED_LEGEND.fr)).toBeVisible()

  // WHEN: the reader submits it empty
  await form.locator('button[type="submit"]').click()

  // THEN: the refusal of the empty fields is written in French
  await expect(form.getByText(/est obligatoire/).first()).toBeVisible()
  await expect(form.getByText(/is required/)).toHaveCount(0)
}

async function expectComboboxNamedByFieldLabel(page: Page, boot: Boot): Promise<void> {
  // GIVEN: a searchable combobox inside a field labelled "Assignee", with no label of its own
  await boot(COMBOBOX_FIELD_APP)

  // WHEN: the page is read, once the combobox has hydrated. The server-drawn
  // control carries the label's id, so reading before hydration would measure
  // markup the reader never keeps.
  await page.goto('/')
  await waitForIslandReady(page, '[data-island="combobox"]')

  // THEN: the combobox is named by its field's label
  await expect(page.getByRole('combobox', { name: 'Assignee' })).toBeVisible()
}

async function expectNewTabButtonsAnnounceIt(page: Page, boot: Boot): Promise<void> {
  // GIVEN: two buttons that open an address in a new tab, and one that stays on the page
  await boot(NEW_TAB_BUTTONS_APP)

  for (const lang of ['en', 'fr'] as const) {
    // WHEN: the page is read in English, then in French
    await page.goto(`/${lang}/`)

    // THEN: each new-tab button keeps its words and announces the new tab
    for (const [testId, words] of [
      ['open-url-button', /^Download the price list/],
      ['navigate-button', /^Read the delivery terms/],
    ] as const) {
      const button = page.getByTestId(testId)
      await expect(button).toHaveAccessibleName(words)
      await expect(button).toHaveAccessibleName(NEW_WINDOW[lang])
    }

    // AND: the button that stays on the page announces nothing extra
    await expect(page.getByTestId('same-tab-button')).toHaveAccessibleName('Contact us')
  }
}

async function expectBadgeShowsFocus(page: Page, boot: Boot): Promise<void> {
  // GIVEN: a page carrying the Sovrium badge in its footer
  await boot(FOOTER_BADGE_APP)
  await page.goto('/')
  const badge = page.getByTestId('sovrium-badge')
  await expect(badge).toBeVisible()

  // WHEN: a keyboard user moves focus onto it
  await page.keyboard.press('Tab')
  await badge.focus()
  expect(await badge.evaluate((el) => el.matches(':focus-visible'))).toBe(true)

  // THEN: it draws a focus indicator
  await expectFocusIndicator(badge, 'the Sovrium badge')
}

async function expectDateFieldShowsFocus(page: Page, boot: Boot): Promise<void> {
  // GIVEN: a hosted form whose deadline is a date field — the date picker's box
  await boot(DATE_FIELD_APP)
  await page.goto('/publish')
  const date = page.getByRole('textbox', { name: 'Read by' })
  await expect(date).toBeVisible()

  // WHEN: a keyboard user moves focus onto it
  await page.keyboard.press('Tab')
  await date.focus()

  // THEN: it draws a focus indicator
  await expectFocusIndicator(date, 'the date field')
}

async function expectOnlyNamedSectionsAreRegions(page: Page, boot: Boot): Promise<void> {
  // GIVEN: a page with an unnamed section and a section named "Opening hours"
  await boot(LANDMARKS_APP)

  // WHEN: the page is read
  await page.goto('/')
  await expect(page.getByTestId('hero-section')).toBeVisible()

  // THEN: the unnamed section carries no explicit region role
  await expect(page.getByTestId('hero-section')).not.toHaveAttribute('role', /./)

  // AND: the only region landmark is the named one, so a landmark list reads
  //      "Opening hours" and never an anonymous "region"
  await expect(page.getByRole('region')).toHaveCount(1)
  await expect(page.getByRole('region', { name: 'Opening hours' })).toBeVisible()
}

async function expectFooterBadgeAddsNoSecondFooter(page: Page, boot: Boot): Promise<void> {
  // GIVEN: a page closed by its own footer, with the badge placed as a footer line
  await boot(LANDMARKS_APP)

  // WHEN: the page is read
  await page.goto('/')
  const badge = page.getByTestId('sovrium-badge')
  await expect(badge).toBeVisible()

  // THEN: the page holds exactly one footer element, the app's own
  const footers = await page.evaluate(() =>
    Array.from(document.querySelectorAll('footer')).map(
      (footer) => footer.getAttribute('data-testid') ?? footer.outerHTML.slice(0, 80)
    )
  )
  expect(footers).toEqual(['site-footer'])

  // AND: the badge line sits after the page's main content, outside any footer
  expect(await badge.evaluate((link) => link.closest('footer') === null)).toBe(true)
  expect(
    await badge.evaluate((link) => {
      const main = document.querySelector('main')
      return main !== null && !main.contains(link)
    })
  ).toBe(true)
}

// ============================================================================
// Tests
// ============================================================================

test.describe('US-ACCESSIBILITY-RGAA-CRITERIA: RGAA criteria beyond an automated scan', () => {
  // ============================================================================
  // SPECIFICATION TESTS (@spec)
  // ============================================================================

  test(
    'APP-ACCESSIBILITY-CRITERIA-001: the Sovrium badge and the dev-mode notice link announce that they open a new tab',
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an app with the badge on, on an instance in dev mode
      // WHEN: the page is read in English and in French
      // THEN: both links announce the new tab in the page language
      await expectBadgeAndDevNoticeAnnounceNewWindow(page, startServerWithSchema)
    }
  )

  test(
    'APP-ACCESSIBILITY-CRITERIA-002: a link the config opens in a new tab announces it in the page language',
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page with a `link` whose target is `_blank`, and a same-window link
      // WHEN: the page is read in English and in French
      // THEN: only the new-tab link adds the announcement, in the page language
      await expectConfigLinkAnnouncesNewWindow(page, startServerWithSchema)
    }
  )

  test(
    'APP-ACCESSIBILITY-CRITERIA-003: the docs contribution links announce that they open a new tab',
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a docs collection with an edit link and an issue link
      // WHEN: an article is read in English and in French
      // THEN: both footer links announce the new tab in the page language
      await expectDocsContributionLinksAnnounceNewWindow(page, startServerWithSchema)
    }
  )

  test(
    'APP-ACCESSIBILITY-CRITERIA-004: the console link to the API reference announces that it opens a new tab',
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the operator console, its administrator signed in
      // WHEN: the API page is opened
      // THEN: the reference link announces the new tab
      await expectConsoleApiLinkAnnouncesNewWindow(page, startServerWithSchema, signIn)
    }
  )

  test(
    'APP-ACCESSIBILITY-CRITERIA-005: a control styled shadow-none still draws its focus ring on keyboard focus',
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the console search trigger, which carries `shadow-none` and a focus-visible ring
      // WHEN: it receives keyboard focus
      // THEN: its computed box-shadow draws the ring
      await expectShadowNoneKeepsFocusRing(page, startServerWithSchema, signIn)
    }
  )

  test(
    'APP-ACCESSIBILITY-CRITERIA-006: every chart part that takes keyboard focus shows a focus indicator',
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a page with a bar chart
      // WHEN: a keyboard user tabs through it
      // THEN: each focused chart part draws an outline or a ring
      await expectChartShowsFocus(page, startServerWithSchema, executeQuery)
    }
  )

  test(
    'APP-ACCESSIBILITY-CRITERIA-007: a modal dialog keeps keyboard focus inside it and returns it on Escape',
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page whose button opens a modal dialog holding a form
      // WHEN: the dialog is open and Tab is pressed twenty times, then Escape
      // THEN: focus never leaves the dialog, the page behind is out of reach,
      //       and Escape closes it with focus back on its button
      await expectModalDialogKeepsFocus(page, startServerWithSchema)
    }
  )

  test(
    'APP-ACCESSIBILITY-CRITERIA-008: a form with required fields exposes them and explains the asterisk in the page language',
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a form with two required fields, on an English and a French page
      // WHEN: the form is read
      // THEN: each required control is exposed as required, and a visible
      //       legend in the page language explains the asterisk
      await expectRequiredFieldsExplained(page, startServerWithSchema)
    }
  )

  test(
    'APP-ACCESSIBILITY-CRITERIA-009: the sign-in form exposes its email and password as required',
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a sign-in page with the email-and-password form
      // WHEN: it is read in English and in French
      // THEN: its email and password controls are exposed as required
      await expectSignInFieldsRequired(page, startServerWithSchema)
    }
  )

  test(
    'APP-ACCESSIBILITY-CRITERIA-010: an empty submit marks the fields in error and announces no generic failure',
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a French form with required fields, untouched
      // WHEN: it is submitted empty
      // THEN: the fields are marked in error and no "L'envoi a échoué." is announced
      await expectEmptySubmitShowsOnlyFieldErrors(page, startServerWithSchema)
    }
  )

  test(
    'APP-ACCESSIBILITY-CRITERIA-011: a failure toast is announced through exactly one live region',
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a form whose email is already on file
      // WHEN: the server refuses the submission
      // THEN: the failure message is announced once, by one live region
      await expectFailureToastAnnouncedOnce(page, startServerWithSchema, executeQuery)
    }
  )

  test(
    'APP-ACCESSIBILITY-CRITERIA-012: an empty state title is not a heading, so the page headings keep their order',
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page with an h1, an empty state, then an h2
      // WHEN: the page is read
      // THEN: the empty state's title is not a heading and no level is skipped
      await expectEmptyStateKeepsHeadingOrder(page, startServerWithSchema)
    }
  )

  test(
    'APP-ACCESSIBILITY-CRITERIA-013: rows the engine draws as list items sit in a list',
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the console's swatches, rows read from the engine into a grid
      // WHEN: the foundations page is read
      // THEN: no list item sits outside a list
      await expectRowsSitInAList(page, startServerWithSchema, signIn)
    }
  )

  test(
    "APP-ACCESSIBILITY-CRITERIA-014: a field's label names its control, a select's trigger included",
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a field over a select and a field over an input, neither control given an id
      // WHEN: the page is read
      // THEN: each control is named by its field's label
      await expectFieldLabelNamesItsControl(page, startServerWithSchema)
    }
  )

  test(
    "APP-ACCESSIBILITY-CRITERIA-015: a board's column titles keep the page's heading order",
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a board under the page's h1, its cards titled with an h3
      // WHEN: the board is read
      // THEN: the column titles are headings and no level is skipped
      await expectBoardKeepsHeadingOrder(page, startServerWithSchema, executeQuery)
    }
  )

  test(
    'APP-ACCESSIBILITY-CRITERIA-016: a form writes its messages in the language its page declares',
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page declared French by its meta.lang, with no languages block
      // WHEN: its form is read, then submitted empty
      // THEN: the legend and the refusals are French
      await expectFormFollowsPageLanguage(page, startServerWithSchema)
    }
  )

  test(
    'APP-ACCESSIBILITY-CRITERIA-017: a searchable combobox inside a field is named by the field label',
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a combobox with no label of its own, inside a labelled field
      // WHEN: the page is read
      // THEN: the combobox takes the field's label as its name
      await expectComboboxNamedByFieldLabel(page, startServerWithSchema)
    }
  )

  test(
    'APP-ACCESSIBILITY-CRITERIA-018: a button that opens an address in a new tab announces it in the page language',
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: buttons opening a new tab through openUrl and through a navigate action
      // WHEN: the page is read in English and in French
      // THEN: only the new-tab buttons add the announcement, in the page language
      await expectNewTabButtonsAnnounceIt(page, startServerWithSchema)
    }
  )

  test(
    'APP-ACCESSIBILITY-CRITERIA-019: the Sovrium badge shows a focus indicator on keyboard focus',
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the badge in its footer placement
      // WHEN: it receives keyboard focus
      // THEN: it draws an outline or a ring
      await expectBadgeShowsFocus(page, startServerWithSchema)
    }
  )

  test(
    "APP-ACCESSIBILITY-CRITERIA-020: a form's native date field shows a focus indicator on keyboard focus",
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a hosted form with a date field
      // WHEN: the field receives keyboard focus
      // THEN: it draws the field's focus ring
      await expectDateFieldShowsFocus(page, startServerWithSchema)
    }
  )

  test(
    'APP-ACCESSIBILITY-CRITERIA-021: a section with no accessible name is not announced as an anonymous region, and a named one stays a region',
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an unnamed section and a section named with aria-label
      // WHEN: the page is read
      // THEN: only the named section is a region landmark
      await expectOnlyNamedSectionsAreRegions(page, startServerWithSchema)
    }
  )

  test(
    'APP-ACCESSIBILITY-CRITERIA-022: the badge placed in the footer adds no second footer element after the page own footer',
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page with its own footer and badge placement footer
      // WHEN: the page is read
      // THEN: one footer element, the app's own; the badge line sits after main, outside it
      await expectFooterBadgeAddsNoSecondFooter(page, startServerWithSchema)
    }
  )

  test(
    'APP-ACCESSIBILITY-CRITERIA-023: a translated new-tab link draws no visible space after its words once the page script has run, in any language',
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a sentence holding a new-tab link whose words are a `$t:` key
      await startServerWithSchema(TRANSLATED_NEW_TAB_APP)

      for (const lang of ['en', 'fr'] as const) {
        // WHEN: the page has loaded in English, then in French
        await page.goto(`/${lang}/`)

        // THEN: the link is exactly as wide as a same-tab link with the same words
        await expectNewTabLinkKeepsItsWidth(page)

        // AND: the space sits inside the hidden notice, as the server wrote it,
        //      so the name reads with a space wherever the notice is not spaced apart
        await expectNoticeCarriesItsOwnSpace(page, NEW_TAB_NOTICE[lang])
        await expect(page.getByTestId('tool-link')).toHaveAccessibleName(
          `Autocode ${NEW_TAB_NOTICE[lang]}`
        )
      }
    }
  )

  test(
    'APP-ACCESSIBILITY-CRITERIA-024: a translated new-tab link keeps its name and width after a language switch and when a remembered language is repainted',
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the same sentence, read at its English address
      await startServerWithSchema(TRANSLATED_NEW_TAB_APP)
      await page.goto('/en/')

      // WHEN: the reader switches to French
      await page.locator('[data-testid="language-switcher"]').click()
      await page.locator('[data-testid="language-option-fr-FR"]').click()
      await expect(page).toHaveURL(/\/fr\/$/)

      // THEN: the link keeps its width, and is named in French with the space kept
      await expectNewTabLinkKeepsItsWidth(page)
      await expectNoticeCarriesItsOwnSpace(page, NEW_TAB_NOTICE.fr)
      await expect(page.getByTestId('tool-link')).toHaveAccessibleName(
        `Autocode ${NEW_TAB_NOTICE.fr}`
      )

      // WHEN: a browser that remembers French but sent no cookie opens the bare
      //       address, so the page script rewords the English document in place
      await page.context().clearCookies()
      await page.goto('/')
      await page.evaluate(() => localStorage.setItem('sovrium_language', 'fr'))
      await page.goto('/')
      await expect(page.locator('[data-new-tab-notice]')).toContainText(NEW_TAB_NOTICE.fr)

      // THEN: the rewritten notice still carries its space, and the width has not moved
      await expectNewTabLinkKeepsItsWidth(page)
      await expectNoticeCarriesItsOwnSpace(page, NEW_TAB_NOTICE.fr)
      await expect(page.getByTestId('tool-link')).toHaveAccessibleName(
        `Autocode ${NEW_TAB_NOTICE.fr}`
      )
    }
  )

  test(
    'APP-ACCESSIBILITY-CRITERIA-025: the skip link on a console page moves focus past the sidebar and the header to the page content',
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the users page of the console, its administrator signed in
      // WHEN: a keyboard user activates the skip link and presses Tab once
      // THEN: focus sits on a control of the page content, past the sidebar and the header
      await expectConsoleSkipLinkPassesChrome(page, startServerWithSchema, signIn)
    }
  )

  test(
    'APP-ACCESSIBILITY-CRITERIA-026: on a console page there is one main landmark, it holds no navigation landmark, and the skip target precedes the page heading',
    { tag: ['@spec', '@domain:accessibility'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: three console pages — the overview, a list and a page bound to one record
      // WHEN: the landmarks of each are read
      // THEN: one main landmark holding no navigation, its skip target ahead of the heading
      await expectConsoleMainHoldsNoNavigation(page, startServerWithSchema, signIn)
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ============================================================================

  test(
    'APP-ACCESSIBILITY-CRITERIA-REGRESSION: a keyboard and screen-reader user meets no audited engine defect',
    { tag: ['@regression', '@domain:accessibility'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      await test.step('APP-ACCESSIBILITY-CRITERIA-001: the badge and dev-mode notice announce a new tab', async () => {
        await expectBadgeAndDevNoticeAnnounceNewWindow(page, startServerWithSchema)
      })

      await test.step('APP-ACCESSIBILITY-CRITERIA-002: a config new-tab link announces it', async () => {
        await expectConfigLinkAnnouncesNewWindow(page, startServerWithSchema)
      })

      await test.step('APP-ACCESSIBILITY-CRITERIA-003: the docs contribution links announce a new tab', async () => {
        await expectDocsContributionLinksAnnounceNewWindow(page, startServerWithSchema)
      })

      await test.step('APP-ACCESSIBILITY-CRITERIA-004: the console API reference link announces a new tab', async () => {
        await expectConsoleApiLinkAnnouncesNewWindow(page, startServerWithSchema, signIn)
      })

      await test.step('APP-ACCESSIBILITY-CRITERIA-005: shadow-none keeps the focus ring', async () => {
        await expectShadowNoneKeepsFocusRing(page, startServerWithSchema, signIn)
      })

      await test.step('APP-ACCESSIBILITY-CRITERIA-006: focused chart parts show focus', async () => {
        await page.context().clearCookies()
        await expectChartShowsFocus(page, startServerWithSchema, executeQuery)
      })

      await test.step('APP-ACCESSIBILITY-CRITERIA-007: a modal dialog keeps and returns focus', async () => {
        // The step before seeded rows; booting an app that drops their table is refused.
        await emptyAppTables(executeQuery)
        await expectModalDialogKeepsFocus(page, startServerWithSchema)
      })

      await test.step('APP-ACCESSIBILITY-CRITERIA-008: required fields are exposed and explained', async () => {
        await expectRequiredFieldsExplained(page, startServerWithSchema)
      })

      await test.step('APP-ACCESSIBILITY-CRITERIA-009: sign-in fields are exposed as required', async () => {
        await expectSignInFieldsRequired(page, startServerWithSchema)
      })

      await test.step('APP-ACCESSIBILITY-CRITERIA-010: an empty submit announces no generic failure', async () => {
        await expectEmptySubmitShowsOnlyFieldErrors(page, startServerWithSchema)
      })

      await test.step('APP-ACCESSIBILITY-CRITERIA-011: a failure toast is announced once', async () => {
        await expectFailureToastAnnouncedOnce(page, startServerWithSchema, executeQuery)
      })

      await test.step('APP-ACCESSIBILITY-CRITERIA-012: an empty state keeps the heading order', async () => {
        // The step before seeded rows; booting an app that drops their table is refused.
        await emptyAppTables(executeQuery)
        await expectEmptyStateKeepsHeadingOrder(page, startServerWithSchema)
      })

      await test.step('APP-ACCESSIBILITY-CRITERIA-013: list items sit in a list', async () => {
        await expectRowsSitInAList(page, startServerWithSchema, signIn)
      })

      await test.step("APP-ACCESSIBILITY-CRITERIA-014: a field's label names its control", async () => {
        await page.context().clearCookies()
        await expectFieldLabelNamesItsControl(page, startServerWithSchema)
      })

      await test.step('APP-ACCESSIBILITY-CRITERIA-015: a board keeps the heading order', async () => {
        await expectBoardKeepsHeadingOrder(page, startServerWithSchema, executeQuery)
      })

      await test.step('APP-ACCESSIBILITY-CRITERIA-016: a form follows its page language', async () => {
        // The step before seeded rows; booting an app that drops their table is refused.
        await emptyAppTables(executeQuery)
        await expectFormFollowsPageLanguage(page, startServerWithSchema)
      })

      await test.step('APP-ACCESSIBILITY-CRITERIA-017: a combobox is named by its field label', async () => {
        await expectComboboxNamedByFieldLabel(page, startServerWithSchema)
      })

      await test.step('APP-ACCESSIBILITY-CRITERIA-018: a new-tab button announces it', async () => {
        await expectNewTabButtonsAnnounceIt(page, startServerWithSchema)
      })

      await test.step('APP-ACCESSIBILITY-CRITERIA-019: the badge shows focus', async () => {
        await expectBadgeShowsFocus(page, startServerWithSchema)
      })

      await test.step('APP-ACCESSIBILITY-CRITERIA-020: a date field shows focus', async () => {
        await expectDateFieldShowsFocus(page, startServerWithSchema)
      })

      await test.step('APP-ACCESSIBILITY-CRITERIA-021: only a named section is a region', async () => {
        await expectOnlyNamedSectionsAreRegions(page, startServerWithSchema)
      })

      await test.step('APP-ACCESSIBILITY-CRITERIA-022: the footer badge adds no second footer', async () => {
        await expectFooterBadgeAddsNoSecondFooter(page, startServerWithSchema)
      })

      await test.step('APP-ACCESSIBILITY-CRITERIA-023: a translated new-tab link draws no visible space, in any language', async () => {
        await startServerWithSchema(TRANSLATED_NEW_TAB_APP)
        for (const lang of ['en', 'fr'] as const) {
          await page.goto(`/${lang}/`)
          await expectNewTabLinkKeepsItsWidth(page)
          await expectNoticeCarriesItsOwnSpace(page, NEW_TAB_NOTICE[lang])
          await expect(page.getByTestId('tool-link')).toHaveAccessibleName(
            `Autocode ${NEW_TAB_NOTICE[lang]}`
          )
        }
      })

      await test.step('APP-ACCESSIBILITY-CRITERIA-024: it keeps its name and width after a switch and a repaint', async () => {
        await page.goto('/en/')
        await page.locator('[data-testid="language-switcher"]').click()
        await page.locator('[data-testid="language-option-fr-FR"]').click()
        await expect(page).toHaveURL(/\/fr\/$/)
        await expectNewTabLinkKeepsItsWidth(page)
        await expectNoticeCarriesItsOwnSpace(page, NEW_TAB_NOTICE.fr)
        await page.context().clearCookies()
        await page.goto('/')
        await page.evaluate(() => localStorage.setItem('sovrium_language', 'fr'))
        await page.goto('/')
        await expect(page.locator('[data-new-tab-notice]')).toContainText(NEW_TAB_NOTICE.fr)
        await expectNewTabLinkKeepsItsWidth(page)
        await expectNoticeCarriesItsOwnSpace(page, NEW_TAB_NOTICE.fr)
        await expect(page.getByTestId('tool-link')).toHaveAccessibleName(
          `Autocode ${NEW_TAB_NOTICE.fr}`
        )
      })

      await test.step('APP-ACCESSIBILITY-CRITERIA-025: the console skip link passes the sidebar and header', async () => {
        await expectConsoleSkipLinkPassesChrome(page, startServerWithSchema, signIn)
      })

      await test.step('APP-ACCESSIBILITY-CRITERIA-026: the console main landmark holds no navigation', async () => {
        await expectConsoleMainHoldsNoNavigation(page, startServerWithSchema, signIn)
      })
    }
  )
})
