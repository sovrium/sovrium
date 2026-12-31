/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the operator console's sidebar — the navigation every console
 * surface is framed by.
 *
 * Source story: docs/user-stories/as-business-admin/admin/console/dashboard/data-nav.md
 * Source: src/admin/config/components/console-shell.ts
 * Related: US-ADMIN-CONSOLE-DASHBOARD-SHELL-SPA (the SPA content-swap this nav composes with)
 *
 * Sovrium is config code-only (ADR-022): the console is an operational DATA
 * console, and its sidebar is grouped by WHAT THE OPERATOR DOES. Overview
 * sits above the groups, unlabelled; then Activity (runs, submissions,
 * conversations), Data (records, files, connections), Audience (analytics,
 * links, templates), People & access (users, access), Instance (environment,
 * audit log, changelog, decisions), Developers (API, MCP, API keys) and Design
 * (the design system). Every group is ONE `navigation` landmark named
 * "Console".
 *
 * ─── A ROW EXISTS ONLY WHEN THE HOST DECLARES ITS FEATURE ──────────────────
 *
 * Each row's page carries a `requires` naming the config that makes it mean
 * something, so a host that declares no automations has no Runs row AND no
 * `/_admin/runs` page — it answers 404 exactly like a path that never existed
 * (anti-enumeration). A group left with no row draws no heading. That is why
 * `dataNavApp` below is a KITCHEN SINK: a sidebar criterion can only be held
 * against a row the host makes exist.
 *
 * ─── EACH GROUP FOLDS, THE CURRENT ONE OPEN (DEC-1689 point 10) ───────────
 *
 * Each named group folds behind its label, `sidebar-07` style: the label is a
 * button carrying `aria-expanded`. The group holding the current page opens on
 * arrival, a group carrying a failure count opens too, every other group is
 * shut, and pressing a label opens or shuts its group (`-037`, `-038`). A shut
 * group's rows stay in the document, in order, so `renderedTopLevelRows` reads
 * the declared sequence whatever is open; a criterion about a row being DRAWN
 * opens its group first (`openGroup`, `openEveryGroup`). The object lists
 * (Records, Submissions, Files, Conversations) are disclosures inside a group.
 *
 * ─── THE PATHS FOLLOW THE LABELS ───────────────────────────────────────────
 *
 * `/records`, `/runs`, `/submissions`, `/files`, `/conversations` and
 * `/analytics` are the addresses. The older ones (`/tables`, `/automations`, `/forms`,
 * `/buckets`, `/agents`, `/pages`, `/users/invitations`, `/users/:email`,
 * `/tables/:table/access/:record`)
 * answer a 301 to their new home inside the mount, query string preserved —
 * so a bookmark keeps working, and the URL stops disagreeing with the
 * breadcrumb. `/footprint` is no old address: Footprint is a page of
 * its own and answers where it stands.
 */

import { firstAccountItem } from '@/specs/admin/_items'
import { CONSOLE_LANGUAGE_SELECT, saveConsoleLanguage } from '@/specs/admin/console/_helpers'
import { test, expect } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Dashboard Admin' }

/** The sidebar's seven group labels, in the order an operator meets them. */
const GROUPS = [
  'Activity',
  'Data',
  'Audience',
  'People & access',
  'Instance',
  'Developers',
  'Design',
] as const
type GroupName = (typeof GROUPS)[number]

/**
 * A group's label: a button inside the one Console landmark, carrying
 * `aria-expanded`. Its accessible name is the label alone; the count it
 * repeats while shut is outside the name.
 */
const groupToggle = (page: Page, group: GroupName) =>
  page.getByTestId('admin-sidebar').getByRole('button', { name: group, exact: true })

/** Every group label the sidebar draws, as buttons. */
const groupToggles = (page: Page) =>
  page.getByTestId('admin-sidebar').locator('nav [data-slot="collapsible-trigger"]')

/**
 * Gate a press on a group label on the `collapsible` islands having mounted.
 * The server draws each label disabled until its island wires it, so a press
 * that lands earlier is refused rather than lost.
 */
const waitForGroupTogglesMounted = async (page: Page): Promise<void> => {
  expect(await groupToggles(page).count(), 'the sidebar drew no group label').toBeGreaterThan(0)
  await expect(
    page.getByTestId('admin-sidebar').locator('nav [data-slot="collapsible-trigger"]:disabled')
  ).toHaveCount(0)
}

/** Open one group, pressing its label only when it is shut. */
const openGroup = async (page: Page, group: GroupName): Promise<void> => {
  await waitForGroupTogglesMounted(page)
  const toggle = groupToggle(page, group)
  // Retried: a failure count landing between the read and the press opens the
  // group first, and the press would then shut it again
  await expect(async () => {
    if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click()
    await expect(toggle).toHaveAttribute('aria-expanded', 'true', { timeout: 1000 })
  }).toPass()
}

/** Open every group the sidebar draws, for a criterion about every row being drawn. */
const openEveryGroup = async (page: Page): Promise<void> => {
  await waitForGroupTogglesMounted(page)
  const labels = await groupToggles(page).evaluateAll((nodes) =>
    nodes.map((node) => node.querySelector('span')?.textContent ?? '')
  )
  for (const label of labels) await openGroup(page, label as GroupName)
}

/**
 * Gate a disclosure GESTURE on the disclosure islands having mounted.
 *
 * The sidebar's expandable rows are `[data-island="sidebar-disclosure"]` hosts
 * whose server-rendered toggle carries `aria-expanded="false"` and NO handler,
 * so a click that lands before the island mounts succeeds and changes nothing.
 * EVERY host is required ready, because each mounts through its own `Suspense`
 * boundary. Call it after the groups holding the disclosures are open.
 */
const waitForSidebarDisclosuresMounted = async (page: Page): Promise<void> => {
  const hosts = page.locator('[data-island="sidebar-disclosure"]')
  const total = await hosts.count()
  expect(total, 'the sidebar rendered no disclosure host at all').toBeGreaterThan(0)
  await expect(
    page.locator('[data-island="sidebar-disclosure"][data-island-ready="true"]')
  ).toHaveCount(total)
}

/** An automation that FAILS on demand: a webhook whose one request cannot connect. */
const FAILING_AUTOMATION = 'sync-crm'

const failingAutomation = {
  name: FAILING_AUTOMATION,
  trigger: { type: 'webhook', method: 'POST' },
  // `maxAttempts: 1` keeps the terminal status `failed` rather than `exhausted`
  retry: { maxAttempts: 1 },
  actions: [
    {
      name: 'push',
      type: 'http',
      operator: 'request',
      // Port 99999 is outside the port range, so the request errors at once
      props: { url: 'http://localhost:99999/nonexistent', method: 'GET' },
    },
  ],
} as const

/** Fire the failing automation and wait until its failed run is recorded. */
async function seedFailedRun(page: Page): Promise<void> {
  await page.request.post(`/api/automations/${FAILING_AUTOMATION}/webhook`, { data: {} })
  await expect
    .poll(async () => {
      const res = await page.request.get(
        `/api/admin/automations/runs?automationName=${FAILING_AUTOMATION}&status=failed`
      )
      if (!res.ok()) return 0
      const body = (await res.json()) as { readonly items?: readonly unknown[] }
      return body.items?.length ?? 0
    })
    .toBeGreaterThan(0)
}

const oauthConnection = (name: string) =>
  ({
    name,
    type: 'oauth2',
    label: 'Google — Drive (OAuth2)',
    props: {
      provider: 'google',
      clientId: 'data-nav-client-id',
      clientSecret: 'data-nav-client-secret-must-not-leak',
      authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
      tokenUrl: 'https://oauth2.googleapis.com/token',
      scopes: ['https://www.googleapis.com/auth/drive.file'],
      redirectUri: `http://localhost:3000/api/admin/connections/${name}/callback`,
      grantType: 'authorizationCode',
      pkce: 'S256',
      scope: 'app',
      authenticationMethod: 'body',
    },
  }) as const

/**
 * The KITCHEN SINK: a host declaring every feature the sidebar can name, so
 * every row exists. It declares no template ASSET: an asset is a file beside
 * the config, which an inline schema has no directory for — the Templates row
 * is held by `specs/admin/console/dashboard/templates-preview.spec.ts`, whose
 * host is a real project on disk.
 *
 * `contacts` comes before `deals`, so `/_admin/records` lands on `contacts`.
 */
const dataNavApp = {
  name: 'admin-dashboard-data-nav-app',
  auth: { strategies: [{ type: 'emailAndPassword' }], apiKeys: true },
  tables: [
    { name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] },
    { name: 'deals', fields: [{ name: 'amount', type: 'single-line-text' }] },
  ],
  forms: [
    {
      id: 1,
      name: 'contact',
      title: 'Contact',
      submitTo: { table: 'contacts' },
      fields: [{ kind: 'table-field', column: 'email', required: true }],
    },
  ],
  automations: [failingAutomation],
  agents: [
    {
      name: 'support-assistant',
      role: 'member',
      systemPrompt: 'You answer questions about the contacts table.',
      tools: { tables: ['contacts'], actions: ['record.read'] },
    },
  ],
  buckets: [{ name: 'documents' }],
  links: [{ slug: 'spring-promo', to: 'https://example.com/pricing' }],
  connections: [oauthConnection('google-drive')],
  decisions: [
    {
      id: 'ADR-001',
      title: 'Email and password before any social provider',
      status: 'accepted',
      date: '2026-01-14',
      deciders: ['Léa Fontaine'],
      touches: ['auth'],
      context:
        'The first operators were internal and had no corporate identity provider to sign in against.',
      decision:
        'Ship email and password, and add a social provider only when a customer asks for one by name.',
      consequences:
        'Sign-in works on day one; anyone federating later pays a migration of existing accounts.',
    },
  ],
  components: [
    {
      name: 'site-header',
      type: 'container',
      children: [{ type: 'text', element: 'h2', content: 'Data Nav Wordmark' }],
    },
  ],
  design: {
    zones: [{ pattern: '/*', zone: 'marketing' }],
    voice: { pronoun: 'you' },
  },
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      components: [{ type: 'text', element: 'h1', content: 'Welcome' }],
    },
  ],
} as const

/**
 * The same host, plus the two languages the console's own French is reachable
 * through — the fixture `-027 .. -029` and `-REGRESSION-2` boot. Separate,
 * because declaring `languages` changes what every other test renders, and the
 * write guard on `auth.user.language` refuses a language the app does not
 * declare.
 */
const dataNavLanguagesApp = {
  ...dataNavApp,
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
    ],
  },
} as const

/** An api-only host: auth with API keys, and tables. No forms, automations, pages… */
const apiOnlyApp = {
  name: 'task-api',
  auth: { strategies: [{ type: 'emailAndPassword' }], apiKeys: true },
  tables: [{ name: 'projects', fields: [{ name: 'title', type: 'single-line-text' }] }],
} as const

/**
 * A CRM-shaped host: tables, two forms, an automation, one agent, a bucket,
 * a connection and one public page — and NO links, decisions, template asset,
 * API keys, component templates or charter.
 */
const crmApp = {
  name: 'atelier-nord',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    { name: 'companies', fields: [{ name: 'name', type: 'single-line-text' }] },
    { name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] },
  ],
  forms: [
    {
      id: 1,
      name: 'add-contact',
      title: 'Add a contact',
      submitTo: { table: 'contacts' },
      fields: [{ kind: 'table-field', column: 'email', required: true }],
    },
    {
      id: 2,
      name: 'newsletter',
      title: 'Newsletter',
      submitTo: { table: 'contacts' },
      fields: [{ kind: 'table-field', column: 'email', required: true }],
    },
  ],
  automations: [failingAutomation],
  agents: [
    {
      name: 'account-assistant',
      role: 'member',
      systemPrompt: 'You summarise a company and its contacts.',
      tools: { tables: ['companies', 'contacts'], actions: ['record.read'] },
    },
  ],
  buckets: [{ name: 'attachments' }],
  connections: [oauthConnection('crm-drive')],
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      components: [{ type: 'text', element: 'h1', content: 'Atelier Nord' }],
    },
  ],
} as const

/** An auth-only host: sign-in and nothing it stores. */
const authOnlyApp = {
  name: 'sign-in-only',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
} as const

/**
 * The way home, which belongs to NO group: a label-less group renders its
 * entry straight into the navigation root, above the first heading, inside no
 * heading of its own. The testid is an ADDRESS and stays `data-nav-overview`.
 */
const HOME_ROW = { testid: 'data-nav-overview', label: 'Overview', href: '/_admin' } as const

/**
 * The kitchen sink's seven groups, in order, with the rows each owns. Every
 * row is a destination: the Design group lists its five pages directly, with
 * no "Design system" parent between the heading and them (`-023`).
 */
const SIDEBAR_SECTIONS = [
  {
    heading: 'Activity',
    rows: [
      { testid: 'data-nav-runs', label: 'Runs', href: '/_admin/runs' },
      { testid: 'data-nav-submissions', label: 'Submissions', href: '/_admin/submissions' },
      { testid: 'data-nav-conversations', label: 'Conversations', href: '/_admin/conversations' },
    ],
  },
  {
    heading: 'Data',
    rows: [
      { testid: 'data-nav-records', label: 'Records', href: '/_admin/records' },
      { testid: 'data-nav-files', label: 'Files', href: '/_admin/files' },
      { testid: 'data-nav-connections', label: 'Connections', href: '/_admin/connections' },
    ],
  },
  {
    heading: 'Audience',
    rows: [
      { testid: 'data-nav-analytics', label: 'Analytics', href: '/_admin/analytics' },
      { testid: 'data-nav-links', label: 'Links', href: '/_admin/links' },
    ],
  },
  {
    heading: 'People & access',
    rows: [
      { testid: 'data-nav-users', label: 'Users', href: '/_admin/users' },
      { testid: 'data-nav-organisation', label: 'Access', href: '/_admin/organisation' },
    ],
  },
  {
    heading: 'Instance',
    rows: [
      { testid: 'developer-nav-env', label: 'Environment', href: '/_admin/env' },
      { testid: 'data-nav-audit-log', label: 'Audit log', href: '/_admin/audit-log' },
      { testid: 'developer-nav-changelog', label: 'Changelog', href: '/_admin/changelog' },
      { testid: 'data-nav-decisions', label: 'Decisions', href: '/_admin/decisions' },
      { testid: 'data-nav-footprint', label: 'Footprint', href: '/_admin/footprint' },
    ],
  },
  {
    heading: 'Developers',
    rows: [
      { testid: 'developer-nav-api', label: 'API', href: '/_admin/api' },
      { testid: 'developer-nav-mcp', label: 'MCP', href: '/_admin/mcp' },
      { testid: 'data-nav-api-keys', label: 'API keys', href: '/_admin/api-keys' },
    ],
  },
  {
    heading: 'Design',
    rows: [
      {
        testid: 'data-nav-design-system-overview',
        label: 'Design system',
        href: '/_admin/design-system',
      },
      {
        testid: 'data-nav-design-system-foundations',
        label: 'Foundations',
        href: '/_admin/design-system/foundations',
      },
      {
        testid: 'data-nav-design-system-components',
        label: 'Components',
        href: '/_admin/design-system/components',
      },
      {
        testid: 'data-nav-design-system-brand',
        label: 'Brand',
        href: '/_admin/design-system/brand',
      },
      {
        testid: 'data-nav-design-system-voice',
        label: 'Voice',
        href: '/_admin/design-system/voice',
      },
    ],
  },
] as const

/** Every top-level row the sidebar can draw, in its declared order. */
const ALL_TOP_LEVEL_ROWS = [
  'data-nav-runs',
  'data-nav-submissions',
  'data-nav-conversations',
  'data-nav-records',
  'data-nav-files',
  'data-nav-connections',
  'data-nav-analytics',
  'data-nav-links',
  'data-nav-templates',
  'data-nav-users',
  'data-nav-organisation',
  'developer-nav-env',
  'data-nav-audit-log',
  'developer-nav-changelog',
  'data-nav-decisions',
  'data-nav-footprint',
  'developer-nav-api',
  'developer-nav-mcp',
  'data-nav-api-keys',
  'data-nav-design-system-overview',
  'data-nav-design-system-foundations',
  'data-nav-design-system-components',
  'data-nav-design-system-brand',
  'data-nav-design-system-voice',
] as const

/** The top-level rows the sidebar actually draws, in document order. */
const renderedTopLevelRows = (page: Page): Promise<readonly string[]> =>
  page.getByTestId('admin-sidebar').evaluate((aside, known: readonly string[]) => {
    const wanted = new Set(known)
    return [...aside.querySelectorAll('[data-testid]')]
      .map((element) => element.getAttribute('data-testid') ?? '')
      .filter((testid) => wanted.has(testid))
  }, ALL_TOP_LEVEL_ROWS)

/** The group labels the sidebar draws, read off their own text in order. */
const renderedGroupLabels = (page: Page): Promise<readonly string[]> =>
  groupToggles(page).evaluateAll((nodes) =>
    // A shut group may carry a count beside its label; the label is the word
    nodes.map((node) => (node.textContent ?? '').replace(/\d+/g, '').trim())
  )

/** The five design-system pages, and one the console does not serve. */
const DESIGN_SYSTEM_CHILDREN = [
  'data-nav-design-system-overview',
  'data-nav-design-system-foundations',
  'data-nav-design-system-components',
  'data-nav-design-system-brand',
  'data-nav-design-system-voice',
] as const

/**
 * Where the current sidebar row sits relative to the sidebar's own view (`-044`):
 * `in view` when its centre is inside its nearest scrolling ancestor's box AND
 * the topmost element at that centre is the row (which catches a row painted
 * under a pinned footer); `no scrolling sidebar region` when the sidebar does not
 * overflow, so the criterion cannot pass on a fixture too short to test it.
 */
const rowInSidebarView = (row: ReturnType<Page['getByTestId']>) =>
  row.evaluate((entry) => {
    const scrolling = (node: Element | null): Element | null => {
      if (node === null) return null
      const style = getComputedStyle(node)
      return /(auto|scroll)/.test(style.overflowY) && node.scrollHeight > node.clientHeight
        ? node
        : scrolling(node.parentElement)
    }
    const region = scrolling(entry.parentElement)
    if (region === null) return 'no scrolling sidebar region'
    const box = entry.getBoundingClientRect()
    const view = region.getBoundingClientRect()
    const x = box.left + box.width / 2
    const y = box.top + box.height / 2
    if (y < view.top || y > view.bottom) return 'outside the sidebar view'
    const top = document.elementFromPoint(x, y)
    return top !== null && (top === entry || entry.contains(top))
      ? 'in view'
      : 'covered by another element'
  })

/**
 * The data-nav app with enough extra tables that the Records list alone runs
 * past the sidebar's fold on a laptop screen, as a real operator's does.
 */
const longRecordsApp = {
  ...dataNavApp,
  tables: [
    ...dataNavApp.tables,
    ...[
      'accounts',
      'contracts',
      'employees',
      'invoices',
      'milestones',
      'payments',
      'products',
      'projects',
      'purchase_orders',
      'refunds',
      'returns',
      'shipments',
      'suppliers',
      'tickets',
      'timesheets',
      'vendors',
      'warehouses',
    ].map((name) => ({
      name,
      fields: [{ name: 'title', type: 'single-line-text' as const }],
    })),
  ],
}

test.describe('US-ADMIN-CONSOLE-DASHBOARD-DATA-NAV: the console sidebar', () => {
  test(
    'ADMIN-DASHBOARD-DATA-NAV-001: on /_admin the root renders the console sidebar + the landing page (no config zones)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in
      await startServerWithSchema(dataNavApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the dashboard root
      await page.goto('/_admin')

      // THEN: the sidebar's one navigation landmark renders …
      await expect(page.getByRole('navigation', { name: 'Console' })).toBeVisible()
      // … and the root is the landing page, which owns one h1 (its greeting is
      // overview.spec.ts's subject)
      await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)

      // AND: the config-zone navigation is gone (Sovrium is config code-only)
      await expect(page.getByRole('navigation', { name: 'Data & Logic' })).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-NAV-002: deep-linking a destination renders the same console sidebar (no config zones)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in
      await startServerWithSchema(dataNavApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin deep-links a destination
      await page.goto('/_admin/users')

      // THEN: the same sidebar landmark renders, and no config-zone navigation
      await expect(page.getByRole('navigation', { name: 'Console' })).toBeVisible()
      await expect(page.getByRole('navigation', { name: 'Data & Logic' })).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-NAV-003: the sidebar shows every destination the host declares as a link pointing inside the mount',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin of the kitchen-sink host, which declares every feature
      await startServerWithSchema(dataNavApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the console root and unfolds every group
      await page.goto('/_admin')
      await openEveryGroup(page)

      // THEN: each destination is a testid-anchored link, labelled, pointing
      // inside the mount. Scoped to the SIDEBAR: which group a row sits under
      // is `-011`'s subject; this is the flat inventory.
      const sidebar = page.getByTestId('admin-sidebar')
      for (const section of SIDEBAR_SECTIONS) {
        for (const row of section.rows) {
          const entry = sidebar.getByTestId(row.testid)
          await expect(entry).toBeVisible()
          await expect(entry).toHaveRole('link')
          await expect(entry).toHaveAttribute('href', row.href)
          await expect(entry).toContainText(row.label)
        }
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-NAV-011: the sidebar groups its rows under seven labelled sections, in order — Activity, Data, Audience, People & access, Instance, Developers, Design — each label a fold control',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin of the kitchen-sink host
      await startServerWithSchema(dataNavApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the console root
      await page.goto('/_admin')

      // THEN: the seven labels appear IN ORDER. Read as a sequence: the order
      // is the answer the grouping gives — what moved first, the instance's
      // own facts late — and seven presence checks would pass any permutation.
      expect(await renderedGroupLabels(page)).toEqual(
        SIDEBAR_SECTIONS.map((section) => section.heading)
      )

      // AND: every label is a fold control named by its label alone, carrying
      // its open state (DEC-1689 point 10)
      const sidebar = page.getByTestId('admin-sidebar')
      for (const group of GROUPS) {
        await expect(groupToggle(page, group)).toHaveCount(1)
        await expect(groupToggle(page, group)).toHaveAttribute('aria-expanded', /^(true|false)$/)
      }

      // AND: the rows read in exactly the declared order — each section's rows,
      // one section after another, a shut group's rows included. A row that
      // drifted into the wrong group changes this sequence even though it is
      // still "in the sidebar".
      expect(await renderedTopLevelRows(page)).toEqual(
        SIDEBAR_SECTIONS.flatMap((section) => section.rows.map((row) => row.testid))
      )

      // AND: with every group opened, every row is a destination — no row
      // between a label and its pages only opens a list
      await openEveryGroup(page)
      for (const section of SIDEBAR_SECTIONS) {
        for (const row of section.rows) {
          const entry = sidebar.getByTestId(row.testid)
          await expect(entry).toContainText(row.label)
          await expect(entry).toHaveRole('link')
          await expect(entry).toHaveAttribute('href', row.href)
        }
      }

      // AND: the rows that LIST objects are collapsed disclosures beside their
      // destination link. Runs and Links are not: neither enumerates objects.
      for (const label of ['Records', 'Submissions', 'Files', 'Conversations']) {
        const toggle = sidebar.getByRole('button', { name: `Expand ${label}` })
        await expect(toggle).toBeVisible()
        await expect(toggle).toHaveAttribute('aria-expanded', 'false')
      }

      // AND: the way home belongs to no section — present once, in no fold
      await expect(sidebar.getByTestId(HOME_ROW.testid)).toHaveCount(1)
      await expect(
        sidebar.locator('[data-sidebar-collapsible]').getByTestId(HOME_ROW.testid)
      ).toHaveCount(0)

      // AND: no other group label is drawn
      for (const retired of ['System', 'Application', 'People']) {
        await expect(sidebar.getByRole('button', { name: retired, exact: true })).toHaveCount(0)
        await expect(sidebar.getByRole('heading', { name: retired, exact: true })).toHaveCount(0)
      }
      await expect(sidebar.getByRole('link', { name: 'Organisation' })).toHaveCount(0)
      for (const retired of [
        'data-nav-tables',
        'data-nav-forms',
        'data-nav-buckets',
        'data-nav-agents',
        'data-nav-automations',
        'data-nav-pages',
        'data-nav-design-system-ui-kit',
        // No "Design system" disclosure sits inside the Design group
        'data-nav-design-system',
        'design-system-nav-children',
      ]) {
        await expect(sidebar.getByTestId(retired)).toHaveCount(0)
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-NAV-017: the sidebar publishes exactly ONE navigation landmark, named Console, holding every group label',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin of the kitchen-sink host
      await startServerWithSchema(dataNavApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the console
      await page.goto('/_admin')

      // THEN: one `nav`. Every group names the same landmark and the renderer
      // folds a CONTIGUOUS run of same-named groups into one, so seven groups
      // read as one navigation with seven labels. A group that stopped naming
      // it — or a reordering that split the run — would mint a second landmark,
      // and only a count can see that.
      const sidebarNavs = page.locator('[data-testid="admin-sidebar"] nav')
      await expect(sidebarNavs).toHaveCount(1)
      await expect(sidebarNavs).toHaveAttribute('aria-label', 'Console')

      // AND: the label-less home group contributes no label — seven, all inside
      // the landmark
      await expect(
        page.locator('[data-testid="admin-sidebar"] [data-slot="collapsible-trigger"]')
      ).toHaveCount(GROUPS.length)
      await expect(groupToggles(page)).toHaveCount(GROUPS.length)

      // AND: no other sidebar landmark is anywhere in the document
      for (const retired of ['Data', 'Developers', 'Overview']) {
        await expect(page.getByRole('navigation', { name: retired, exact: true })).toHaveCount(0)
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-NAV-018: every sidebar destination resolves INSIDE the /_admin mount, and the identity row leads to the console home rather than out of it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin of the kitchen-sink host
      await startServerWithSchema(dataNavApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the console and unfolds every group
      await page.goto('/_admin')

      // THEN: every navigable row points under the mount base. Asserted over
      // the SET, so a row added tomorrow is covered the day it lands — and an
      // added row authored as `/_admin/foo` would be doubled to
      // `/_admin/_admin/foo` by the mount's prefixing.
      const mountHrefs = await page
        .locator('[data-testid="admin-sidebar"] nav a[href]')
        .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('href') ?? ''))

      // A lower bound first: `every()` over an empty list passes vacuously
      expect(mountHrefs.length).toBeGreaterThanOrEqual(
        SIDEBAR_SECTIONS.reduce(
          (total, section) => total + section.rows.filter((row) => row.href !== null).length,
          0
        )
      )
      for (const href of mountHrefs) {
        expect(href === '/_admin' || href.startsWith('/_admin/')).toBe(true)
        expect(href).not.toContain('/_admin/_admin')
      }

      // AND: the identity row is the way back to the console's front page
      const identity = page
        .getByTestId('admin-sidebar')
        .getByRole('link', { name: /Console home$/ })
      await expect(identity).toHaveCount(1)
      await expect(identity).toHaveAttribute('href', '/_admin')
      await expect(identity).not.toHaveAttribute('target', /.*/)
      await expect(page.locator('[data-testid="admin-sidebar"] a[target="_blank"]')).toHaveCount(0)

      // AND: on a deep surface the breadcrumb's home crumb anchors the mount
      await page.goto('/_admin/users')
      await expect(
        page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link').first()
      ).toHaveAttribute('href', '/_admin')
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-NAV-012: expanding an object disclosure lazy-loads its objects, which deep-link and activate both the parent + child rows',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the console root with the Data and Activity groups
      // unfolded. The host declares `contacts` and `deals`, so the Records
      // disclosure has objects to lazy-load on first expand.
      await startServerWithSchema(dataNavApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin')
      await openGroup(page, 'Data')
      await waitForSidebarDisclosuresMounted(page)

      const sidebar = page.getByTestId('admin-sidebar')
      // Sanity: the Records disclosure starts collapsed (no child links yet)
      await expect(sidebar.getByRole('button', { name: 'Expand Records' })).toHaveAttribute(
        'aria-expanded',
        'false'
      )
      await expect(sidebar.getByTestId('data-nav-records-contacts')).toHaveCount(0)

      // The chevron's settled orientation, read off the drawn glyph's box and
      // POLLED: it carries a 150ms transition, so a single read lands on a
      // frame of the turn rather than on the state it settles in.
      const chevronAspect = () =>
        sidebar
          .getByRole('button', { name: /(Expand|Collapse) Records/ })
          .locator('svg')
          .evaluate((svg) => {
            const boxes = [...svg.children].map((shape) => shape.getBoundingClientRect())
            const left = Math.min(...boxes.map((box) => box.left))
            const right = Math.max(...boxes.map((box) => box.right))
            const top = Math.min(...boxes.map((box) => box.top))
            const bottom = Math.max(...boxes.map((box) => box.bottom))
            return Math.round(((right - left) / (bottom - top)) * 10) / 10
          })
      await expect.poll(chevronAspect).toBeLessThanOrEqual(0.6)

      // WHEN: the admin expands Records
      await sidebar.getByRole('button', { name: 'Expand Records' }).click()

      // THEN: the toggle flips to a collapse affordance, and the chevron turns
      await expect(sidebar.getByRole('button', { name: 'Collapse Records' })).toHaveAttribute(
        'aria-expanded',
        'true'
      )
      await expect.poll(chevronAspect).toBeGreaterThanOrEqual(1.8)

      // AND: the object list lazy-loads — `contacts` deep-links to its grid
      const child = sidebar.getByTestId('data-nav-records-contacts')
      await expect(child).toBeVisible()
      await expect(child).toHaveRole('link')
      await expect(child).toHaveAttribute('href', '/_admin/records/contacts')

      // WHEN: the admin follows it
      await child.click()

      // THEN: the contacts grid mounts, and BOTH parent and child are current
      await expect(page).toHaveURL('/_admin/records/contacts')
      await expect(page.getByRole('grid', { name: 'Records contacts' })).toBeVisible()
      await expect(sidebar.getByTestId('data-nav-records')).toHaveAttribute('aria-current', 'page')
      await expect(sidebar.getByTestId('data-nav-records-contacts')).toHaveAttribute(
        'aria-current',
        'page'
      )

      // AND: Conversations lazy-loads the same way, from its own endpoint
      // (`/api/admin/agents`). Activity is shut now — the reader left it for
      // Data — so it is unfolded again first.
      await expect(sidebar.getByTestId('data-nav-conversations-support-assistant')).toHaveCount(0)
      await openGroup(page, 'Activity')
      await waitForSidebarDisclosuresMounted(page)
      await sidebar.getByRole('button', { name: 'Expand Conversations' }).click()
      const agentChild = sidebar.getByTestId('data-nav-conversations-support-assistant')
      await expect(agentChild).toBeVisible()
      await expect(agentChild).toHaveRole('link')
      await expect(agentChild).toHaveAttribute('href', '/_admin/conversations/support-assistant')

      await agentChild.click()
      await expect(page).toHaveURL('/_admin/conversations/support-assistant')
      await expect(sidebar.getByTestId('data-nav-conversations')).toHaveAttribute(
        'aria-current',
        'page'
      )
      await expect(agentChild).toHaveAttribute('aria-current', 'page')
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-NAV-013: an object disclosure auto-expands when its section is the active surface (and stays collapsed elsewhere), and Conversations opens on the app’s own agent, listed before the built-in System agent',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in
      await startServerWithSchema(dataNavApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin is on the root, with the Data group unfolded by hand
      await page.goto('/_admin')

      // THEN: Records stays collapsed — nothing in it is active
      const sidebar = page.getByTestId('admin-sidebar')
      await expect(sidebar.getByRole('button', { name: 'Expand Records' })).toHaveAttribute(
        'aria-expanded',
        'false'
      )

      // WHEN: the admin navigates into Records (it lands on the first table)
      await page.goto('/_admin/records')

      // THEN: the Records disclosure auto-expands and lists its tables
      const collapseRecords = sidebar.getByRole('button', { name: 'Collapse Records' })
      await expect(collapseRecords).toBeVisible()
      await expect(collapseRecords).toHaveAttribute('aria-expanded', 'true')
      await expect(sidebar.getByTestId('data-nav-records-contacts')).toBeVisible()

      // AND: its sibling Files stays collapsed — only the active section opens
      await expect(sidebar.getByRole('button', { name: 'Expand Files' })).toHaveAttribute(
        'aria-expanded',
        'false'
      )

      // WHEN: the admin navigates into Conversations instead
      await page.goto('/_admin/conversations')

      // THEN: Conversations auto-expands (its group opening with it) and lists
      // its agents, while Records collapses back
      const collapseConversations = sidebar.getByRole('button', {
        name: 'Collapse Conversations',
      })
      await expect(collapseConversations).toBeVisible()
      await expect(collapseConversations).toHaveAttribute('aria-expanded', 'true')
      await expect(sidebar.getByTestId('data-nav-conversations-support-assistant')).toBeVisible()
      await expect(sidebar.getByRole('button', { name: 'Expand Records' })).toHaveAttribute(
        'aria-expanded',
        'false'
      )

      // AND: the bare Conversations address landed on the app's own agent, not
      // on the engine's built-in System agent — the app comes before the engine
      // in the operator's chrome — and the agent list reads in that order: the
      // agents the app declares first, System last
      await expect(page).toHaveURL('/_admin/conversations/support-assistant')
      const agentRows = await sidebar
        .locator('[data-testid^="data-nav-conversations-"]')
        .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-testid')))
      expect(agentRows).toEqual([
        'data-nav-conversations-support-assistant',
        'data-nav-conversations-system',
      ])
      const index = await page.request.get('/api/admin/agents')
      expect(index.status()).toBe(200)
      const names = (
        (await index.json()) as { readonly items: ReadonlyArray<{ readonly name: string }> }
      ).items.map((agent) => agent.name)
      expect(names).toEqual(['support-assistant', 'system'])
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-NAV-006: deep-linking the Users destination opens the REAL account directory inside the shell with the matching row active',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in
      await startServerWithSchema(dataNavApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the Users page renders
      await page.goto('/_admin/users')

      // THEN: it renders inside the shell — the home crumb is the app's brand label
      await expect(
        page.getByRole('link', { name: 'Admin Dashboard Data Nav App' })
      ).toHaveAttribute('href', '/_admin')
      const breadcrumb = page.getByRole('navigation', { name: 'Breadcrumb' })
      await expect(breadcrumb.getByRole('link', { name: 'Data', exact: true })).toHaveCount(0)

      // AND: the REAL directory — the h1 by TEXT (it is `sr-only` on a data
      // surface, so `toBeVisible()` would assert nothing) and the breadcrumb leaf
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Users')
      await expect(breadcrumb.locator('[aria-current="page"]')).toHaveText('Users')
      // The directory draws its accounts (DEC-1689 point 6): the signed-in
      // admin's own account is its first
      await expect(firstAccountItem(page)).toBeVisible()
      await expect(page.getByText('This destination is coming soon.')).toHaveCount(0)

      // AND: the Users row is current, drawn under its group (People & access),
      // which is open on arrival because it holds the page being read
      await expect(groupToggle(page, 'People & access')).toHaveAttribute('aria-expanded', 'true')
      await expect(page.getByTestId('data-nav-users')).toBeVisible()
      await expect(page.getByTestId('data-nav-users')).toHaveAttribute('aria-current', 'page')
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-NAV-007: every destination the host declares is reachable (200); an unknown deep-link 404s',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin of the kitchen-sink host
      await startServerWithSchema(dataNavApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN/THEN: every declared destination answers 200 (object pages follow
      // their redirect to the first object)
      for (const path of [
        '/_admin/runs',
        '/_admin/submissions',
        '/_admin/conversations',
        '/_admin/records',
        '/_admin/files',
        '/_admin/users',
        '/_admin/organisation',
        '/_admin/analytics',
        '/_admin/footprint',
        '/_admin/links',
        '/_admin/api',
        '/_admin/mcp',
        '/_admin/api-keys',
        '/_admin/connections',
        '/_admin/env',
        '/_admin/changelog',
        '/_admin/decisions',
        '/_admin/design-system',
        '/_admin/design-system/components',
        '/_admin/design-system/brand',
        '/_admin/design-system/voice',
      ]) {
        const response = await page.goto(path)
        expect(response?.status(), path).toBe(200)
      }

      // AND: an unknown destination 404s — it is not a real route
      const bogus = await page.goto('/_admin/bogus')
      expect(bogus?.status()).toBe(404)
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-NAV-008: the URL-derived active row stays in sync across the root → a destination and browser back/forward',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the console root, with the Data group unfolded
      await startServerWithSchema(dataNavApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin')

      // WHEN: the admin opens Records from the sidebar
      await page.getByTestId('data-nav-records').click()

      // THEN: the URL and the active row track it (Records lands on its first table)
      await expect(page).toHaveURL('/_admin/records/contacts')
      await expect(page.getByTestId('data-nav-records')).toHaveAttribute('aria-current', 'page')

      // WHEN: the admin presses BACK
      await page.goBack()

      // THEN: the root is re-derived from the URL — the home row is current again
      await expect(page).toHaveURL('/_admin')
      await expect(page.getByTestId(HOME_ROW.testid)).toHaveAttribute('aria-current', 'page')
      await expect(page.getByTestId('data-nav-records')).not.toHaveAttribute('aria-current', 'page')

      // WHEN: the admin presses FORWARD
      await page.goForward()

      // THEN: the active row is re-applied from the URL
      await expect(page).toHaveURL('/_admin/records/contacts')
      await expect(page.getByTestId('data-nav-records')).toHaveAttribute('aria-current', 'page')
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-NAV-009: a bare object-page destination 302-redirects to its first object and mounts the full-width grid (no in-pane rail, no placeholder)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in (the host declares `contacts` then `deals`)
      await startServerWithSchema(dataNavApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin deep-links the bare Records destination
      await page.goto('/_admin/records')

      // THEN: it lands on the FIRST declared table's grid
      await expect(page).toHaveURL('/_admin/records/contacts')
      await expect(page.getByRole('grid', { name: 'Records contacts' })).toBeVisible()

      // AND: the object list is the sidebar disclosure, not a second in-pane rail
      await expect(page.getByRole('navigation', { name: 'Tables' })).toHaveCount(0)
      await expect(page.getByText('This destination is coming soon.')).toHaveCount(0)

      // AND: the Records row is current through the redirect
      await expect(page.getByTestId('data-nav-records')).toHaveAttribute('aria-current', 'page')
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-NAV-010: selecting an object from the sidebar disclosure keeps the matching parent + child rows active through the object sub-path',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on a table grid; Records is auto-expanded (`-013`)
      await startServerWithSchema(dataNavApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/records')
      const sidebar = page.getByTestId('admin-sidebar')

      // WHEN: the admin selects a DIFFERENT table from the disclosure
      await sidebar.getByTestId('data-nav-records-deals').click()

      // THEN: the grid swaps, and parent + child carry `aria-current`
      await expect(page).toHaveURL('/_admin/records/deals')
      await expect(page.getByRole('grid', { name: 'Records deals' })).toBeVisible()
      await expect(sidebar.getByTestId('data-nav-records')).toHaveAttribute('aria-current', 'page')
      await expect(sidebar.getByTestId('data-nav-records-deals')).toHaveAttribute(
        'aria-current',
        'page'
      )
      await expect(page.getByRole('navigation', { name: 'Data & Logic' })).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-NAV-014: the Audience section carries a Links row, after Analytics',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startAuthenticatedServerWithSchema, createAuthenticatedAdmin, page }) => {
      // GIVEN: an authenticated console whose host declares a link — the one
      // feature that makes the Links row exist
      await startAuthenticatedServerWithSchema({
        name: 'data-nav-links',
        links: [{ slug: 'spring-promo', to: 'https://example.com/pricing' }],
      })
      await createAuthenticatedAdmin({
        email: 'admin@example.com',
        password: 'SecurePass123!',
        name: 'Admin User',
      })

      // WHEN: the operator opens the console and unfolds Audience
      await page.goto('/_admin')
      await openGroup(page, 'Audience')

      // THEN: the row is present and navigable
      const links = page.getByTestId('data-nav-links')
      await expect(links).toBeVisible()
      await expect(links).toHaveAttribute('href', '/_admin/links')

      // AND: it sits right after Analytics — what the app serves outward, after
      // who reads it. Asserted as a position, because a row that drifted
      // elsewhere would still be "in the sidebar".
      const order = await renderedTopLevelRows(page)
      expect(order).toContain('data-nav-analytics')
      expect(order.indexOf('data-nav-links')).toBe(order.indexOf('data-nav-analytics') + 1)
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-NAV-019: the sidebar names each subject once — Footprint in one row of its own, no Invitations row beside Users — Footprint answers at its own address and the old Invitations address moves to the tab that answers it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the console root, every group unfolded
      await startServerWithSchema(dataNavApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin')
      // WHEN: every group is unfolded

      // THEN: each subject has one row. Footprint is its own page,
      // so it is named once, in a row of its own that leads to it —
      // never a second row for the audience — and Invitations stays a tab of
      // Users, with no row of its own
      await expect(page.getByTestId('data-nav-footprint')).toHaveCount(1)
      await expect(page.getByTestId('data-nav-footprint')).toHaveAttribute(
        'href',
        '/_admin/footprint'
      )
      await expect(page.getByTestId('data-nav-invitations')).toHaveCount(0)

      // AND: the row that remains for each subject is the one naming it
      await expect(page.getByTestId('data-nav-analytics')).toHaveAttribute(
        'href',
        '/_admin/analytics'
      )
      await expect(page.getByTestId('data-nav-users')).toHaveAttribute('href', '/_admin/users')

      // AND: the Footprint address answers where it stands, and the old
      // Invitations address answers a permanent move to the TAB that now holds
      // it — a bookmark keeps working and lands on the right half
      const footprint = await page.request.get('/_admin/footprint', { maxRedirects: 0 })
      expect(footprint.status()).toBe(200)
      const invitations = await page.request.get('/_admin/users/invitations', { maxRedirects: 0 })
      expect(invitations.status()).toBe(301)
      expect(invitations.headers()['location']).toBe('/_admin/users?tab=invitations')
    }
  )

  /**
   * THE BUILD CHIP IS AN IDENTITY LINE, AND A BARE NUMBER IS NOT ONE.
   *
   * `v1.4.2` is a version; `1.4.2` is a number next to a name. The `v` is drawn
   * as a `::before` so the chip can still collapse with `:empty` on an app that
   * declares no version — two halves, two boots (`-020`, `-021`).
   */
  test(
    'ADMIN-DASHBOARD-DATA-NAV-020: the sidebar build chip reads the app version with a v qualifier',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an app declaring a version, with an admin signed in
      await startServerWithSchema({ ...dataNavApp, version: '2.7.1' }, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the console root renders its sidebar head
      await page.goto('/_admin')

      // THEN: the chip carries the declared build
      const chip = page.getByTestId('sidebar-version')
      await expect(chip).toBeVisible()
      // AND: the `v` is part of the chip's text, so the build is read and
      // copied whole — never a painted prefix a reader cannot select
      await expect(chip).toHaveText('v2.7.1')
      expect(await chip.ariaSnapshot(), 'the build chip draws no v qualifier').toBe(
        '- text: v2.7.1'
      )

      // AND: it is painted rather than merely declared
      const width = await chip.evaluate((element) => element.getBoundingClientRect().width)
      expect(width, 'the build chip renders in no space at all').toBeGreaterThan(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-NAV-021: the build chip collapses entirely when the app declares no version — no pill, and no lone v',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: the same app with no `version` declared
      await startServerWithSchema(dataNavApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the console root renders its sidebar head
      await page.goto('/_admin')

      // THEN: no chip is drawn at all, so neither an empty pill nor a lone v
      // can be painted — the identity row still names the app
      await expect(page.getByTestId('sidebar-version')).toHaveCount(0)

      // AND (positive control): the sidebar head itself is drawn, so the
      // absence above is the chip's and not the whole row's
      await expect(page.getByTestId('sidebar-engine')).toContainText('Sovrium v')
    }
  )

  /**
   * THE OTHER HALF OF THE IDENTITY ROW: `<app> v<ver>` over `Sovrium v<engine>`.
   * The engine half is read from `$app.engineVersion` (`APP-PAGES-APP-VARS-009`),
   * never from the serving app's version, which under a mount is the operator's.
   */
  test(
    'ADMIN-DASHBOARD-DATA-NAV-022: the identity row names the engine under the app, and reports the engine version rather than the app one',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an app declaring a version of its own, with an admin signed in
      await startServerWithSchema({ ...dataNavApp, version: '2.7.1' }, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the console root renders its sidebar head
      await page.goto('/_admin')
      await expect(page.getByTestId('sidebar-version')).toHaveText('v2.7.1')

      // THEN: the engine half carries what the engine reports about itself.
      // Fetched with NO headers: any header on `page.request` drops the session.
      const reported = await page.request.get('/api/admin/config/version')
      expect(reported.ok(), 'the engine version endpoint did not answer').toBeTruthy()
      const { version: engineVersion } = (await reported.json()) as { version: string }
      expect(engineVersion, 'the fixture cannot tell the two versions apart').not.toBe('2.7.1')

      const head = await page
        .getByTestId('admin-sidebar')
        .getByRole('link', { name: /Console home$/ })
        .innerText()
        .then((text) => text.replaceAll(/\s+/g, ' '))

      expect(head, 'the sidebar head does not name the engine').toContain(
        `Sovrium v${engineVersion}`
      )

      // AND: the app comes FIRST — the rule is an order, not a pair of facts
      expect(head.indexOf('2.7.1'), 'the sidebar head lost the app version').toBeGreaterThan(-1)
      expect(
        head.indexOf('2.7.1'),
        'the engine is named before the app it is running'
      ).toBeLessThan(head.indexOf('Sovrium v'))
    }
  )

  /**
   * THE DESIGN GROUP IS ITS OWN LIST.
   *
   * The design-system pages are the Design group's rows, one level under its
   * heading: a "Design system" disclosure inside the group only re-asked the
   * question the heading had just answered. On the root the group is shut, so
   * its rows are drawn once its label is pressed, and the first of them
   * is named after the section itself — "Design system" — rather than a
   * second "Overview" beside the console's own. On `/design-system/brand` the
   * current mark sits on the Brand row and on NOTHING else.
   */
  test(
    'ADMIN-DASHBOARD-DATA-NAV-023: the Design group lists its five pages directly under its label, and the current mark lands on the page being read',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin of the kitchen-sink host
      await startServerWithSchema(dataNavApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the console root and unfolds the Design group
      await page.goto('/_admin')
      await openGroup(page, 'Design')

      // AND: the section's first row is named after the section, not "Overview"
      await expect(page.getByTestId('data-nav-design-system-overview')).toHaveText('Design system')

      // THEN: the group holds exactly the five design-system pages this host
      // declares the facets of, in order, every one a destination — and no UI kit
      const leaves = page.locator('[data-testid^="data-nav-design-system-"]')
      expect(
        await leaves.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-testid')))
      ).toEqual([...DESIGN_SYSTEM_CHILDREN])
      for (const testid of DESIGN_SYSTEM_CHILDREN) {
        const row = page.getByTestId(testid)
        await expect(row).toBeVisible()
        await expect(row).toHaveRole('link')
        await expect(row).toHaveAttribute('href', /^\/_admin\/design-system/)
      }
      await expect(page.getByTestId('data-nav-design-system-ui-kit')).toHaveCount(0)

      // AND: nothing sits between the label and its pages — no second
      // "Design system" disclosure re-opening the list the label just opened
      await expect(page.getByTestId('data-nav-design-system')).toHaveCount(0)
      await expect(page.getByTestId('design-system-nav-children')).toHaveCount(0)
      await expect(
        page.getByTestId('admin-sidebar').getByRole('button', { name: 'Design system' })
      ).toHaveCount(0)

      // WHEN: one of those pages is being read
      await page.getByTestId('data-nav-design-system-brand').click()
      await expect(page).toHaveURL('/_admin/design-system/brand')

      // THEN: its row says so, and nothing else does
      await expect(page.getByTestId('data-nav-design-system-brand')).toHaveAttribute(
        'aria-current',
        'page'
      )
      await expect(page.locator('[data-testid="admin-sidebar"] [aria-current="page"]')).toHaveCount(
        1
      )
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-NAV-026: Access follows Users in the People & access group, inside the mount, and takes the current mark on its own page',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in
      await startServerWithSchema(dataNavApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the console root and unfolds People & access
      await page.goto('/_admin')
      await openGroup(page, 'People & access')
      const sidebar = page.getByTestId('admin-sidebar')
      const row = sidebar.getByTestId('data-nav-organisation')

      // THEN: the row is a destination pointing INSIDE the mount, named for
      // what the page answers — who can reach what, never "Organisation"
      await expect(row).toBeVisible()
      await expect(row).toHaveRole('link')
      await expect(row).toHaveAttribute('href', '/_admin/organisation')
      await expect(row).toHaveText('Access')

      // AND: it comes right after Users — who can get in, then what they reach
      const order = await renderedTopLevelRows(page)
      expect(order.indexOf('data-nav-organisation')).toBe(order.indexOf('data-nav-users') + 1)

      // AND: there is exactly one, and it does not claim the root as its page
      await expect(sidebar.getByTestId('data-nav-organisation')).toHaveCount(1)
      await expect(row).not.toHaveAttribute('aria-current', /.*/)

      // WHEN: the operator follows it
      await page.goto('/_admin/organisation')

      // THEN: the row is the marked one, and nothing else is
      await expect(sidebar.getByTestId('data-nav-organisation')).toHaveAttribute(
        'aria-current',
        'page'
      )
      await expect(sidebar.locator('[aria-current="page"]')).toHaveCount(1)
    }
  )

  // ==========================================================================
  // THE CONSOLE'S OWN LANGUAGE (-027 .. -029)
  //
  // The console's language is a PER-USER setting edited on `/_admin/profile`.
  // `-028` and `-029` read the SERVER's bytes rather than the DOM: the client
  // script repaints from `localStorage`, so a DOM read would pass on the
  // repaint and prove nothing about what Sovrium sent. The sidebar's group
  // headings are the discriminating half — resolved server-side, carrying no
  // translation attribute, exactly what the client repaint cannot reach.
  // ==========================================================================

  test(
    'ADMIN-DASHBOARD-DATA-NAV-027: the console aside carries no language control — the setting is on the profile page',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed into the console
      await startServerWithSchema(dataNavLanguagesApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: they open the console root (the claim is about persistent chrome)
      await page.goto('/_admin')

      // THEN: nothing in the aside — and nothing elsewhere in the chrome — offers
      // a language. The suite runs at 1280px, where a language control WOULD be drawn,
      // which is the only reason its absence here means anything.
      await expect(page.locator('[data-testid="admin-sidebar"]')).toBeVisible()
      await expect(
        page.locator('[data-testid="admin-sidebar"] [data-testid="language-switcher"]')
      ).toHaveCount(0)
      await expect(page.getByTestId('language-switcher')).toHaveCount(0)

      // AND — the positive half: the setting still exists, on the profile page
      await page.goto('/_admin/profile')
      await expect(
        page.getByTestId('profile-language').locator(CONSOLE_LANGUAGE_SELECT)
      ).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-NAV-028: saving Français on the profile page makes the SERVER compose the console in French, sidebar headings included',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed into the console
      await startServerWithSchema(dataNavLanguagesApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // CONTROL: English is ESTABLISHED, not assumed — the browser context
      // inherits the machine's OS locale, so "it starts English" would be a
      // fact about the laptop
      await page.goto('/_admin/profile')
      await saveConsoleLanguage(page, 'en-US')

      const before = await (await page.request.get('/_admin')).text()
      expect(before).toContain('lang="en-US"')
      expect(before).toContain('People')
      expect(before).not.toContain('Personnes')

      // WHEN: the operator saves Français on their own profile (re-navigated so
      // the status line is empty, or the English confirmation satisfies the wait)
      await page.goto('/_admin/profile')
      await saveConsoleLanguage(page, 'fr-FR')

      // THEN: the next document the SERVER composes is French …
      const after = await (await page.request.get('/_admin')).text()
      expect(after).toContain('lang="fr-FR"')
      expect(after).not.toContain('lang="en-US"')

      // AND — the discriminating half: the sidebar's group headings are French
      expect(after).toContain('Personnes')
      expect(after).toContain('Activité')

      // AND: the choice holds across a navigation
      const nextSurface = await (await page.request.get('/_admin/organisation')).text()
      expect(nextSurface).toContain('lang="fr-FR"')
      expect(nextSurface).toContain('Personnes')

      // AND — the way back
      await page.goto('/_admin/profile')
      await saveConsoleLanguage(page, 'en-US')
      const reverted = await (await page.request.get('/_admin')).text()
      expect(reverted).toContain('lang="en-US"')
      expect(reverted).toContain('People')

      // AND — the preference belongs to the ACCOUNT (`APP-LANGUAGES-058` pins the rank)
      await page.goto('/_admin/profile')
      await saveConsoleLanguage(page, 'fr-FR')
      expect(await (await page.request.get('/_admin')).text()).toContain('lang="fr-FR"')
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-NAV-029: no raw $t: token reaches the rendered console in either language, a key missing from the French table falling back rather than printing itself',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed into the console
      await startServerWithSchema(dataNavLanguagesApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // The root (the landing), the profile (the densest form) and the
      // organisation page (the densest surface overall)
      const surfaces = ['/_admin', '/_admin/profile', '/_admin/organisation'] as const

      await page.goto('/_admin/profile')
      await saveConsoleLanguage(page, 'en-US')

      // WHEN: each surface is read in English
      for (const surface of surfaces) {
        const served = await (await page.request.get(surface)).text()
        // CONTROL: the surface rendered — an absence sweep over a 404 passes
        expect(served).toContain('lang="en-US"')
        // THEN: no unresolved token
        expect(served).not.toContain('$t:')
      }

      // WHEN: the operator saves French
      await page.goto('/_admin/profile')
      await saveConsoleLanguage(page, 'fr-FR')

      // THEN: the same holds — the French table is a second dictionary kept by hand
      for (const surface of surfaces) {
        const served = await (await page.request.get(surface)).text()
        expect(served).toContain('lang="fr-FR"')
        expect(served).not.toContain('$t:')
      }

      // AND: a key absent from the French table resolves to the default string
      const frenchRoot = await (await page.request.get('/_admin')).text()
      expect(frenchRoot).toContain('Sovrium')
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-NAV-024: the way home is the first row of the sidebar — after the identity row, before the first section label — and is current only on the console root',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in, on the console root
      await startServerWithSchema(dataNavApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin')

      const sidebar = page.locator('[data-testid="admin-sidebar"]')
      const home = sidebar.getByTestId(HOME_ROW.testid)
      await expect(home).toBeVisible()
      await expect(home).toHaveRole('link')
      await expect(home).toHaveAttribute('href', HOME_ROW.href)
      await expect(home).toHaveText(HOME_ROW.label)

      // THEN: identity row, then home, then the first group label — an ORDER,
      // because the order IS the decision. `textContent` (not `innerText`, which
      // reports CSS-uppercased text); only DRAWN nodes.
      const head = await sidebar
        .locator('a, [data-slot="collapsible-trigger"]')
        .filter({ visible: true })
        .evaluateAll((nodes) =>
          nodes
            .slice(0, 3)
            .map(
              (node) => `${node.tagName}:${(node.textContent ?? '').replaceAll(/\s+/g, ' ').trim()}`
            )
        )
      // (the identity row draws the app's initials before its name)
      expect(head[0]).toMatch(/^A:.*Admin Dashboard Data Nav App/)
      expect(head[1]).toBe('A:Overview')
      expect(head[2]).toMatch(/^BUTTON:Activity/)

      // AND: it is inside no group of its own
      await expect(
        sidebar.locator('[data-sidebar-collapsible]').getByTestId(HOME_ROW.testid)
      ).toHaveCount(0)

      // AND: on the root it is the current row, and the ONLY one
      await expect(home).toHaveAttribute('aria-current', 'page')
      await expect(sidebar.locator('[aria-current="page"]')).toHaveCount(1)

      // WHEN: the admin opens any other console surface
      await page.goto('/_admin/users')

      // THEN: the way home steps aside for the row that owns the surface
      await expect(sidebar.getByTestId(HOME_ROW.testid)).not.toHaveAttribute('aria-current', 'page')
      await expect(sidebar.getByTestId('data-nav-users')).toHaveAttribute('aria-current', 'page')

      // AND: the page publishes TWO navigation landmarks — the sidebar and the
      // breadcrumb — and no third minted by the home row
      await expect(page.getByRole('navigation')).toHaveCount(2)
      for (const name of ['Console', 'Breadcrumb']) {
        await expect(page.getByRole('navigation', { name })).toHaveCount(1)
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-NAV-025: Decisions follows Changelog in the Instance group, Footprint closing it, and Decisions stays the current row through a record sub-path',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the console
      await startServerWithSchema(dataNavApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin')

      // THEN: Instance reads in its declared order — Environment, Audit log,
      // Changelog, then Decisions: why the config is this way, after everything
      // it explains — and Footprint, its own page, closes
      // the group after Decisions
      const instance = SIDEBAR_SECTIONS.find((section) => section.heading === 'Instance')
      const expected = instance?.rows.map((row) => row.testid) ?? []
      expect(expected.length).toBeGreaterThan(0)
      const rendered = (await renderedTopLevelRows(page)).filter((testid) =>
        (expected as readonly string[]).includes(testid)
      )
      expect(rendered).toEqual(expected)

      // WHEN: the operator unfolds Instance and opens the register
      await openGroup(page, 'Instance')
      await page.getByTestId('data-nav-decisions').click()

      // THEN: the row is current
      await expect(page).toHaveURL('/_admin/decisions')
      await expect(page.getByTestId('data-nav-decisions')).toHaveAttribute('aria-current', 'page')

      // WHEN: the operator opens one decision — a sub-path with no row of its own
      await page.goto('/_admin/decisions/ADR-001')

      // THEN: Decisions is STILL current, and nothing else is
      await expect(page.getByTestId('data-nav-decisions')).toHaveAttribute('aria-current', 'page')
      await expect(page.locator('[data-testid="admin-sidebar"] [aria-current="page"]')).toHaveCount(
        1
      )
    }
  )

  // ==========================================================================
  // A ROW EXISTS ONLY WHEN THE HOST DECLARES ITS FEATURE (-031 .. -036)
  // ==========================================================================

  test(
    'ADMIN-DASHBOARD-DATA-NAV-031: an api-only host draws only the groups and rows its config declares — no Activity group at all',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a host with auth (API keys on) and one table — no forms,
      // automations, agents, buckets, links, connections, decisions or pages
      await startServerWithSchema(apiOnlyApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the console
      await page.goto('/_admin')

      // THEN: six groups — Activity has no row on this host, so it draws no
      // label rather than an empty group
      expect(await renderedGroupLabels(page)).toEqual([
        'Data',
        'Audience',
        'People & access',
        'Instance',
        'Developers',
        'Design',
      ])

      // AND: exactly these rows, in this order — the audit log is the
      // instance's own record, so every host has it
      expect(await renderedTopLevelRows(page)).toEqual([
        'data-nav-records',
        'data-nav-analytics',
        'data-nav-users',
        'data-nav-organisation',
        'developer-nav-env',
        'data-nav-audit-log',
        'developer-nav-changelog',
        // Footprint is the instance's own measure, so every host has it too
        'data-nav-footprint',
        'developer-nav-api',
        'developer-nav-mcp',
        'data-nav-api-keys',
        // The design system offers only what an undeclared `design` still has —
        // its overview and its foundations
        'data-nav-design-system-overview',
        'data-nav-design-system-foundations',
      ])
      await openGroup(page, 'Design')
      await expect(page.getByTestId('data-nav-design-system-overview')).toBeVisible()
      await expect(page.getByTestId('data-nav-design-system-foundations')).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-NAV-032: a CRM-shaped host draws Runs, Submissions, Conversations, Records, Files, Connections, Analytics, Users and Access, and nothing it does not declare',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a CRM — tables, two forms, an automation, an agent, a bucket, a
      // connection and one public page; no links, decisions, template asset,
      // API keys, component templates or charter
      await startServerWithSchema(crmApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the console and unfolds every group
      await page.goto('/_admin')

      // THEN: all seven groups draw a label …
      expect(await renderedGroupLabels(page)).toEqual([...GROUPS])

      // AND: exactly the rows this config makes exist, in order
      expect(await renderedTopLevelRows(page)).toEqual([
        'data-nav-runs',
        'data-nav-submissions',
        'data-nav-conversations',
        'data-nav-records',
        'data-nav-files',
        'data-nav-connections',
        'data-nav-analytics',
        'data-nav-users',
        'data-nav-organisation',
        'developer-nav-env',
        'data-nav-audit-log',
        'developer-nav-changelog',
        'data-nav-footprint',
        'developer-nav-api',
        'developer-nav-mcp',
        'data-nav-design-system-overview',
        'data-nav-design-system-foundations',
      ])

      // AND: its Submissions list holds its two forms
      await openGroup(page, 'Activity')
      await waitForSidebarDisclosuresMounted(page)
      await page.getByRole('button', { name: 'Expand Submissions' }).click()
      await expect(page.getByTestId('data-nav-submissions-add-contact')).toHaveAttribute(
        'href',
        '/_admin/submissions/add-contact'
      )
      await expect(page.getByTestId('data-nav-submissions-newsletter')).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-NAV-033: every page of a feature the host does not declare answers 404 — its list, a child of it, exactly like an unknown path — while the declared ones answer 200',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin of the api-only host
      await startServerWithSchema(apiOnlyApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // CONTROL: a path that never existed answers 404 — the shape every
      // undeclared feature must share, so a feature's absence says nothing an
      // unknown path would not
      const unknown = await page.request.get('/_admin/bogus', { maxRedirects: 0 })
      expect(unknown.status()).toBe(404)

      // WHEN/THEN: each undeclared feature, at its list and at a child
      for (const path of [
        '/_admin/runs',
        '/_admin/runs/123',
        '/_admin/submissions',
        '/_admin/submissions/contact',
        '/_admin/conversations',
        '/_admin/conversations/system',
        '/_admin/files',
        '/_admin/files/system',
        '/_admin/links',
        '/_admin/links/spring-promo',
        '/_admin/templates',
        '/_admin/connections',
        '/_admin/decisions',
        '/_admin/decisions/ADR-001',
        '/_admin/design-system/brand',
        '/_admin/design-system/voice',
        '/_admin/design-system/components',
        '/_admin/design-system/components/site-header',
      ]) {
        const response = await page.request.get(path, { maxRedirects: 0 })
        expect(response.status(), path).toBe(404)
      }

      // AND: the features it DOES declare, and the pages every host has, answer
      for (const path of [
        '/_admin/records/projects',
        '/_admin/users',
        '/_admin/organisation',
        '/_admin/analytics',
        '/_admin/api',
        '/_admin/mcp',
        '/_admin/api-keys',
        '/_admin/env',
        '/_admin/changelog',
        '/_admin/design-system',
        '/_admin/design-system/foundations',
      ]) {
        const response = await page.request.get(path, { maxRedirects: 0 })
        expect(response.status(), path).toBe(200)
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-NAV-034: an empty declaration is no declaration — `automations: []` and `buckets: []` draw no Runs or Files row and their pages answer 404',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an api-only host that writes two keys down but declares nothing
      // in them (`forms` refuses an empty list at validation, so it is not one
      // of them — it stays undeclared)
      await startServerWithSchema(
        { ...apiOnlyApp, automations: [], buckets: [] },
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the console
      await page.goto('/_admin')

      // THEN: no row for any of the three, and no Activity group
      const rows = await renderedTopLevelRows(page)
      for (const absent of ['data-nav-submissions', 'data-nav-runs', 'data-nav-files']) {
        expect(rows).not.toContain(absent)
      }
      // (CONTROL: the labels are drawn, so the absence is not a missing sidebar)
      await expect(groupToggle(page, 'Data')).toHaveCount(1)
      await expect(groupToggle(page, 'Activity')).toHaveCount(0)

      // AND: their pages answer exactly as an undeclared feature does
      for (const path of ['/_admin/submissions', '/_admin/runs', '/_admin/files']) {
        expect((await page.request.get(path, { maxRedirects: 0 })).status(), path).toBe(404)
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-NAV-035: the system assistant alone does not make a Conversations row — a host with an AI provider and no agent has none, and its page answers 404',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an api-only host with an AI provider configured, so the built-in
      // system assistant exists — but no `agents[]`
      await startServerWithSchema(apiOnlyApp, {
        adminBootstrap: ADMIN,
        env: { AI_PROVIDER: 'openai', AI_MODEL: 'gpt-4o-mini' },
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the console
      await page.goto('/_admin')

      // THEN: no Conversations row — the assistant's history belongs to the
      // Overview's assistant, not to a section of its own
      expect(await renderedTopLevelRows(page)).not.toContain('data-nav-conversations')
      // (CONTROL: the labels are drawn, so the absence is not a missing sidebar)
      await expect(groupToggle(page, 'Data')).toHaveCount(1)
      await expect(groupToggle(page, 'Activity')).toHaveCount(0)

      // AND: neither the list nor the system assistant's own page is served
      for (const path of ['/_admin/conversations', '/_admin/conversations/system']) {
        expect((await page.request.get(path, { maxRedirects: 0 })).status(), path).toBe(404)
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-NAV-036: a host storing nothing has no Data group and no Access, its Analytics page draws no tab strip, and its Footprint row opens the instance footprint',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a host with sign-in and nothing else — no table, form, bucket or page
      await startServerWithSchema(authOnlyApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the console
      await page.goto('/_admin')

      // THEN: no Data group, People & access holds Users alone, Audience
      // holds Analytics
      expect(await renderedGroupLabels(page)).toEqual([
        'Audience',
        'People & access',
        'Instance',
        'Developers',
        'Design',
      ])
      const rows = await renderedTopLevelRows(page)
      expect(rows).toContain('data-nav-users')
      expect(rows).not.toContain('data-nav-organisation')
      expect(rows).toContain('data-nav-analytics')

      // AND: Access — who can reach what — has nothing to map, so it 404s
      expect((await page.request.get('/_admin/organisation', { maxRedirects: 0 })).status()).toBe(
        404
      )

      // WHEN: the admin unfolds Audience and opens Analytics
      await openGroup(page, 'Audience')
      await page.getByTestId('data-nav-analytics').click()

      // THEN: Analytics is one page with no tab strip — Footprint is a page of its own
      await expect(page).toHaveURL('/_admin/analytics')
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Analytics')
      await expect(page.getByRole('tablist')).toHaveCount(0)

      // WHEN: the admin unfolds Instance and follows the Footprint row instead
      await openGroup(page, 'Instance')
      await page.getByTestId('data-nav-footprint').click()

      // THEN: it opens the instance's footprint, which a host serving no page
      // still has
      await expect(page).toHaveURL('/_admin/footprint')
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Footprint')
      await expect(page.getByRole('region', { name: 'Measured' })).toBeVisible()
    }
  )

  // ==========================================================================
  // EACH GROUP FOLDS, THE CURRENT ONE OPEN (-037, -038) — DEC-1689 point 10
  // ==========================================================================

  test(
    'ADMIN-DASHBOARD-DATA-NAV-037: on arrival only the group holding the current page and a group carrying a failure count are open, every other group is shut, and a failure count sits on the row it counts',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin of the kitchen-sink host, no run has failed yet — but
      // its one OAuth2 connection has never been authorized, so the Connections
      // row (Data) carries a failure count of 1 from the first boot
      await startServerWithSchema(dataNavApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the console root — the home row is current, and
      // it belongs to no group
      await page.goto('/_admin')

      // THEN: the waiting connection's count lands on its own row, and its
      // group opens for it, so the failure is never folded away on arrival
      await expect(page.getByTestId('data-nav-connections')).toContainText('1')
      await expect(groupToggle(page, 'Data')).toHaveAttribute('aria-expanded', 'true')
      await expect(page.getByTestId('data-nav-connections')).toBeVisible()

      // AND: every group holding neither the current page nor a failure is
      // shut, its rows out of sight
      for (const group of GROUPS.filter((name) => name !== 'Data')) {
        await expect(groupToggle(page, group), group).toHaveAttribute('aria-expanded', 'false')
      }
      for (const testid of ['data-nav-runs', 'data-nav-users', 'data-nav-audit-log']) {
        await expect(page.getByTestId(testid), testid).toBeHidden()
      }

      // WHEN: a run fails, and the admin opens the Users directory
      await seedFailedRun(page)
      await page.goto('/_admin/users')

      // THEN: the group holding the current page is open …
      await expect(groupToggle(page, 'People & access')).toHaveAttribute('aria-expanded', 'true')
      await expect(page.getByTestId('data-nav-users')).toHaveAttribute('aria-current', 'page')

      // … the Activity group opens for its failed run, the count on the Runs row …
      await expect(groupToggle(page, 'Activity')).toHaveAttribute('aria-expanded', 'true')
      await expect(page.getByTestId('data-nav-runs')).toBeVisible()
      await expect(page.getByTestId('data-nav-runs')).toContainText('1')

      // … and a group with neither stays shut
      for (const group of ['Audience', 'Instance', 'Developers', 'Design'] as const) {
        await expect(groupToggle(page, group), group).toHaveAttribute('aria-expanded', 'false')
      }
      await expect(page.getByTestId('data-nav-api-keys')).toBeHidden()
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-NAV-038: pressing a group label opens or shuts its group, and a shut group repeats its failure count beside the label while the label stays its accessible name',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a kitchen-sink host with one failed run, the admin on a table grid
      await startServerWithSchema(dataNavApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedFailedRun(page)
      await page.goto('/_admin/records/contacts')
      await expect(page.getByTestId('data-nav-runs')).toContainText('1')

      const activity = groupToggle(page, 'Activity')

      // CONTROL: the label is a fold control, open for its failure, and while
      // open it reads its label alone — the count is on the Runs row
      await waitForGroupTogglesMounted(page)
      await expect(activity).toHaveAttribute('aria-expanded', 'true')
      await expect(activity).toHaveText('Activity')

      // WHEN: the operator presses the label
      await activity.click()

      // THEN: the group shuts — the Runs row leaves the view — and the label
      // repeats the count, outside its accessible name, which stays the label
      await expect(activity).toHaveAttribute('aria-expanded', 'false')
      await expect(page.getByTestId('data-nav-runs')).toBeHidden()
      await expect(activity).toContainText('1')
      await expect(activity).toHaveAccessibleName('Activity')

      // WHEN: the operator presses it again
      await activity.click()

      // THEN: the group opens, its rows drawn and its label alone again
      await expect(activity).toHaveAttribute('aria-expanded', 'true')
      await expect(page.getByTestId('data-nav-runs')).toBeVisible()
      await expect(activity).toHaveText('Activity')

      // AND: a shut group opens the same way — Developers, shut on this page
      const developers = groupToggle(page, 'Developers')
      await expect(developers).toHaveAttribute('aria-expanded', 'false')
      await developers.click()
      await expect(developers).toHaveAttribute('aria-expanded', 'true')
      await expect(page.getByTestId('data-nav-api-keys')).toBeVisible()
    }
  )

  // ==========================================================================
  // THE OLD ADDRESSES MOVE, THEY DO NOT BREAK (-039 .. -041)
  // ==========================================================================

  test(
    'ADMIN-DASHBOARD-DATA-NAV-039: every old console address answers a permanent move to its new one inside the mount, query string kept',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin of the kitchen-sink host
      await startServerWithSchema(dataNavApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN/THEN: each old address answers 301 with the new one, in ONE hop
      for (const [from, to] of [
        ['/_admin/tables', '/_admin/records'],
        ['/_admin/forms', '/_admin/submissions'],
        ['/_admin/buckets', '/_admin/files'],
        ['/_admin/agents', '/_admin/conversations'],
        ['/_admin/automations', '/_admin/runs'],
        ['/_admin/automations?tab=automations', '/_admin/runs?tab=automations'],
        ['/_admin/pages', '/_admin/analytics'],
        ['/_admin/pages?tab=footprint', '/_admin/analytics?tab=footprint'],
        ['/_admin/users/invitations', '/_admin/users?tab=invitations'],
      ] as const) {
        const response = await page.request.get(from, { maxRedirects: 0 })
        expect(response.status(), from).toBe(301)
        expect(response.headers()['location'], from).toBe(to)
      }

      // AND: a target carrying its own query takes the incoming one after it
      const merged = await page.request.get('/_admin/users/invitations?page=2', {
        maxRedirects: 0,
      })
      expect(merged.status()).toBe(301)
      expect(merged.headers()['location']).toBe('/_admin/users?tab=invitations&page=2')

      // AND: Footprint, its own page, is no old address —
      // it answers where it stands
      expect((await page.request.get('/_admin/footprint', { maxRedirects: 0 })).status()).toBe(200)

      // AND: following one lands on the page that answers it
      await page.goto('/_admin/forms')
      await expect(page).toHaveURL(/\/_admin\/submissions\/contact$/)
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-NAV-040: an old address naming an object moves with its object — to its new path, or to the drawer or tab that now shows it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin of the kitchen-sink host
      await startServerWithSchema(dataNavApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN/THEN: the captured segment travels to the new address. A segment
      // already percent-encoded in the request is carried as it arrived — the
      // `@` of an email stays `%40` whether it lands in a path or a query.
      for (const [from, to] of [
        ['/_admin/tables/contacts', '/_admin/records/contacts'],
        ['/_admin/tables/contacts?record=3', '/_admin/records/contacts?record=3'],
        ['/_admin/forms/contact', '/_admin/submissions/contact'],
        ['/_admin/buckets/documents', '/_admin/files/documents'],
        ['/_admin/agents/support-assistant', '/_admin/conversations/support-assistant'],
        ['/_admin/automations/runs/42', '/_admin/runs/42'],
        ['/_admin/tables/contacts/access/7', '/_admin/records/contacts?record=7&tab=access'],
      ] as const) {
        const response = await page.request.get(from, { maxRedirects: 0 })
        expect(response.status(), from).toBe(301)
        expect(response.headers()['location'], from).toBe(to)
      }

      // AND: one account is still a page of its own at `/users/:id`, so it answers
      // rather than moves
      const directory = await page.request.get('/api/admin/users?q=admin%40example.com')
      const { users } = (await directory.json()) as {
        readonly users: ReadonlyArray<{ readonly id: string; readonly email: string }>
      }
      const adminId = users.find((user) => user.email === 'admin@example.com')?.id
      expect(adminId, 'the admin is in the directory').toBeDefined()
      const account = await page.request.get(`/_admin/users/${adminId}`, { maxRedirects: 0 })
      expect(account.status()).toBe(200)

      // AND: a literal old address wins over that parametrised route, which
      // would also match it — Invitations is a tab, not an account called
      // "invitations"
      const invitations = await page.request.get('/_admin/users/invitations', { maxRedirects: 0 })
      expect(invitations.headers()['location']).toBe('/_admin/users?tab=invitations')
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-NAV-041: an anonymous caller receives 404 on an old address and on a new one — never a redirect',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a console nobody is signed into
      await startServerWithSchema(dataNavApp, { adminBootstrap: ADMIN })

      // WHEN/THEN: the old address does not announce where the console moved
      // it — a 301 would answer "this is a console, and its records are here"
      for (const path of [
        '/_admin/tables',
        '/_admin/tables/contacts',
        '/_admin/users/invitations',
        '/_admin/records',
        '/_admin/runs',
      ]) {
        const response = await request.get(path, { maxRedirects: 0 })
        expect(response.status(), path).toBe(404)
        expect(response.headers()['location'], path).toBeUndefined()
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-NAV-042: every console tab is titled with the host app’s name and then the page, in the operator’s language',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin of a host whose config declares no `displayName`, so its
      // name is the slug title-cased — what `$app.label` prints — and whose
      // console can be read in English or French
      await startServerWithSchema(dataNavLanguagesApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/profile')
      await saveConsoleLanguage(page, 'en-US')

      // ─── WHY THE HOST'S NAME, AND WHY READ OFF THE RESPONSE ────────────────
      //
      // A tab naming the engine would read alike across every instance an operator has
      // open, so the title is the host's `$app.label`, then the page. It is read off
      // the server's response body as well as the live document, because a literal
      // `$app.label` that a client repaint happened to cover would pass a `toHaveTitle`
      // alone.
      const english = [
        ['/_admin/records/contacts', 'Admin Dashboard Data Nav App — Records'],
        ['/_admin/users', 'Admin Dashboard Data Nav App — Users'],
        ['/_admin/organisation', 'Admin Dashboard Data Nav App — Access'],
      ] as const

      // WHEN: each surface is opened in English
      for (const [path, title] of english) {
        const served = await (await page.request.get(path)).text()
        // CONTROL: the surface rendered, in the language asked for
        expect(served, path).toContain('lang="en-US"')

        // THEN: the server's head carries the host's name and the page, and no
        // reference survives anywhere in the document
        expect(served, path).toContain(`<title>${title}</title>`)
        expect(served, path).not.toContain('$app.')
        expect(served, path).not.toContain('Sovrium — ')

        // AND: so does the tab the operator is holding
        await page.goto(path)
        await expect(page).toHaveTitle(title)
      }

      // WHEN: the operator saves French
      await page.goto('/_admin/profile')
      await saveConsoleLanguage(page, 'fr-FR')

      // THEN: the same host name leads the French page name
      for (const [path, title] of [
        ['/_admin/records/contacts', 'Admin Dashboard Data Nav App — Enregistrements'],
        ['/_admin/users', 'Admin Dashboard Data Nav App — Utilisateurs'],
      ] as const) {
        const served = await (await page.request.get(path)).text()
        expect(served, path).toContain('lang="fr-FR"')
        expect(served, path).toContain(`<title>${title}</title>`)
        expect(served, path).not.toContain('$app.')
        await page.goto(path)
        await expect(page).toHaveTitle(title)
      }
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one workflow over the console sidebar
  // ==========================================================================
  test(
    'ADMIN-DASHBOARD-DATA-NAV-REGRESSION: an admin browses the console from its landing page, opens a table from the sidebar, confirms every declared destination is reachable while an unknown deep-link 404s, and verifies back/forward keeps the active row in sync',
    { tag: ['@regression', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, playwright, executeQuery }) => {
      test.setTimeout(150_000)

      await test.step('Setup: boot app + sign in admin + open home', async () => {
        await startServerWithSchema(dataNavApp, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/_admin')
      })

      await test.step('ADMIN-DASHBOARD-DATA-NAV-001: the root renders the console sidebar + the landing page (no config zones)', async () => {
        await expect(page.getByRole('navigation', { name: 'Console' })).toBeVisible()
        await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
        await expect(page.getByRole('navigation', { name: 'Data & Logic' })).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-DATA-NAV-037 (root half): on the landing page the Data group opens for its waiting connection, counted on its row, and the others are shut', async () => {
        await expect(page.getByTestId('data-nav-connections')).toContainText('1')
        await expect(groupToggle(page, 'Data')).toHaveAttribute('aria-expanded', 'true')
        for (const group of ['Activity', 'People & access', 'Instance'] as const) {
          await expect(groupToggle(page, group), group).toHaveAttribute('aria-expanded', 'false')
        }
        await expect(page.getByTestId('data-nav-users')).toBeHidden()
      })

      await test.step('ADMIN-DASHBOARD-DATA-NAV-024: the way home leads the sidebar, outside every section, and is current on the root', async () => {
        const sidebar = page.locator('[data-testid="admin-sidebar"]')
        const home = sidebar.getByTestId(HOME_ROW.testid)
        await expect(home).toHaveAttribute('href', HOME_ROW.href)
        await expect(home).toHaveText(HOME_ROW.label)
        await expect(home).toHaveAttribute('aria-current', 'page')
        await expect(
          sidebar.locator('[data-sidebar-collapsible]').getByTestId(HOME_ROW.testid)
        ).toHaveCount(0)
        // The sidebar and the breadcrumb — no landmark minted for the home row
        await expect(page.getByRole('navigation')).toHaveCount(2)
      })

      await test.step('ADMIN-DASHBOARD-DATA-NAV-002: the same console sidebar renders (no config zones)', async () => {
        await expect(page.getByRole('navigation', { name: 'Console' })).toBeVisible()
        await expect(page.getByRole('navigation', { name: 'Data & Logic' })).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-DATA-NAV-003 + ADMIN-DASHBOARD-DATA-NAV-011 + ADMIN-DASHBOARD-DATA-NAV-017: every declared link, under seven group labels in order, in one landmark', async () => {
        const sidebar = page.locator('[data-testid="admin-sidebar"]')
        expect(await renderedGroupLabels(page)).toEqual([...GROUPS])
        await expect(sidebar.locator('nav')).toHaveCount(1)
        await expect(sidebar.locator('nav')).toHaveAttribute('aria-label', 'Console')
        expect(await renderedTopLevelRows(page)).toEqual(
          SIDEBAR_SECTIONS.flatMap((section) => section.rows.map((row) => row.testid))
        )
        for (const section of SIDEBAR_SECTIONS) {
          for (const row of section.rows) {
            const entry = sidebar.getByTestId(row.testid)
            await expect(entry).toHaveRole('link')
            await expect(entry).toHaveAttribute('href', row.href)
            await expect(entry).toContainText(row.label)
          }
        }
        await expect(sidebar.getByText('Coming soon')).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-DATA-NAV-018: every sidebar destination resolves inside the /_admin mount', async () => {
        const mountHrefs = await page
          .locator('[data-testid="admin-sidebar"] nav a[href]')
          .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('href') ?? ''))
        expect(mountHrefs.length).toBeGreaterThanOrEqual(16)
        for (const href of mountHrefs) {
          expect(href === '/_admin' || href.startsWith('/_admin/')).toBe(true)
          expect(href).not.toContain('/_admin/_admin')
        }
        await expect(
          page.getByTestId('admin-sidebar').getByRole('link', { name: /Console home$/ })
        ).toHaveAttribute('href', '/_admin')
        await expect(page.locator('[data-testid="admin-sidebar"] a[target="_blank"]')).toHaveCount(
          0
        )
      })

      await test.step('ADMIN-DASHBOARD-DATA-NAV-014 + ADMIN-DASHBOARD-DATA-NAV-026: Links follows Analytics, Access follows Users', async () => {
        const order = await renderedTopLevelRows(page)
        expect(order.indexOf('data-nav-links')).toBe(order.indexOf('data-nav-analytics') + 1)
        expect(order.indexOf('data-nav-organisation')).toBe(order.indexOf('data-nav-users') + 1)
      })

      await test.step('ADMIN-DASHBOARD-DATA-NAV-019: the sidebar names each subject once', async () => {
        await expect(page.getByTestId('data-nav-footprint')).toHaveCount(1)
        await expect(page.getByTestId('data-nav-footprint')).toHaveAttribute(
          'href',
          '/_admin/footprint'
        )
        await expect(page.getByTestId('data-nav-invitations')).toHaveCount(0)
        await expect(page.getByTestId('data-nav-analytics')).toHaveAttribute(
          'href',
          '/_admin/analytics'
        )
      })

      await test.step('ADMIN-DASHBOARD-DATA-NAV-025: Decisions follows Changelog, Footprint closes the Instance group, and Decisions survives a record sub-path', async () => {
        const order = await renderedTopLevelRows(page)
        expect(order.indexOf('data-nav-decisions')).toBe(
          order.indexOf('developer-nav-changelog') + 1
        )
        expect(order.indexOf('data-nav-footprint')).toBe(order.indexOf('data-nav-decisions') + 1)
        await page.goto('/_admin/decisions/ADR-001')
        await expect(page.getByTestId('data-nav-decisions')).toHaveAttribute('aria-current', 'page')
        await expect(
          page.locator('[data-testid="admin-sidebar"] [aria-current="page"]')
        ).toHaveCount(1)
        await page.goto('/_admin')
      })

      await test.step('ADMIN-DASHBOARD-DATA-NAV-012: expanding the Records disclosure lazy-loads its objects (a deep-linkable child link)', async () => {
        await openGroup(page, 'Data')
        await openGroup(page, 'Activity')
        await waitForSidebarDisclosuresMounted(page)
        const sidebar = page.getByTestId('admin-sidebar')
        await sidebar.getByRole('button', { name: 'Expand Records' }).click()
        await expect(sidebar.getByRole('button', { name: 'Collapse Records' })).toHaveAttribute(
          'aria-expanded',
          'true'
        )
        const child = sidebar.getByTestId('data-nav-records-contacts')
        await expect(child).toHaveRole('link')
        await expect(child).toHaveAttribute('href', '/_admin/records/contacts')
        await sidebar.getByRole('button', { name: 'Expand Conversations' }).click()
        await expect(
          sidebar.getByTestId('data-nav-conversations-support-assistant')
        ).toHaveAttribute('href', '/_admin/conversations/support-assistant')
      })

      await test.step('ADMIN-DASHBOARD-DATA-NAV-006: navigating to Users opens the REAL account directory in-shell with the matching row active', async () => {
        await openGroup(page, 'People & access')
        await page.getByTestId('data-nav-users').click()
        await expect(page).toHaveURL('/_admin/users')
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Users')
        await expect(
          page.getByRole('navigation', { name: 'Breadcrumb' }).locator('[aria-current="page"]')
        ).toHaveText('Users')
        // The directory draws its accounts (DEC-1689 point 6)
        await expect(firstAccountItem(page)).toBeVisible()
        await expect(page.getByTestId('data-nav-users')).toHaveAttribute('aria-current', 'page')
      })

      await test.step('ADMIN-DASHBOARD-DATA-NAV-009: a bare object-page destination redirects to its first object and mounts the full-width grid', async () => {
        await openGroup(page, 'Data')
        await page.getByTestId('data-nav-records').click()
        await expect(page).toHaveURL('/_admin/records/contacts')
        await expect(page.getByRole('grid', { name: 'Records contacts' })).toBeVisible()
        await expect(page.getByRole('navigation', { name: 'Tables' })).toHaveCount(0)
        await expect(page.getByTestId('data-nav-records')).toHaveAttribute('aria-current', 'page')
      })

      await test.step('ADMIN-DASHBOARD-DATA-NAV-013: the Records disclosure auto-expands now that its section is the active surface', async () => {
        const sidebar = page.getByTestId('admin-sidebar')
        await expect(sidebar.getByRole('button', { name: 'Collapse Records' })).toHaveAttribute(
          'aria-expanded',
          'true'
        )
        await expect(sidebar.getByTestId('data-nav-records-deals')).toBeVisible()
        await expect(sidebar.getByRole('button', { name: 'Expand Files' })).toHaveAttribute(
          'aria-expanded',
          'false'
        )
      })

      await test.step('ADMIN-DASHBOARD-DATA-NAV-010: selecting an object from the sidebar disclosure keeps the parent + child rows active', async () => {
        const sidebar = page.getByTestId('admin-sidebar')
        await sidebar.getByTestId('data-nav-records-deals').click()
        await expect(page).toHaveURL('/_admin/records/deals')
        await expect(page.getByRole('grid', { name: 'Records deals' })).toBeVisible()
        await expect(sidebar.getByTestId('data-nav-records')).toHaveAttribute(
          'aria-current',
          'page'
        )
        await expect(sidebar.getByTestId('data-nav-records-deals')).toHaveAttribute(
          'aria-current',
          'page'
        )
      })

      await test.step('ADMIN-DASHBOARD-DATA-NAV-008 (history): back/forward re-derive the active row from the URL', async () => {
        await page.goBack()
        await expect(page).toHaveURL('/_admin/records/contacts')
        await expect(page.getByTestId('data-nav-records')).toHaveAttribute('aria-current', 'page')
        await page.goForward()
        await expect(page).toHaveURL('/_admin/records/deals')
        await expect(page.getByTestId('data-nav-records')).toHaveAttribute('aria-current', 'page')
      })

      await test.step('ADMIN-DASHBOARD-DATA-NAV-007: declared destinations are reachable (200) while an unknown deep-link 404s', async () => {
        for (const path of ['/_admin/connections', '/_admin/footprint']) {
          expect((await page.goto(path))?.status(), path).toBe(200)
        }
        expect((await page.goto('/_admin/bogus'))?.status()).toBe(404)
      })

      await test.step('ADMIN-DASHBOARD-DATA-NAV-039 + ADMIN-DASHBOARD-DATA-NAV-040: old addresses move to their new ones, objects and queries included', async () => {
        for (const [from, to] of [
          ['/_admin/tables', '/_admin/records'],
          ['/_admin/pages?tab=footprint', '/_admin/analytics?tab=footprint'],
          ['/_admin/users/invitations', '/_admin/users?tab=invitations'],
          ['/_admin/tables/contacts/access/7', '/_admin/records/contacts?record=7&tab=access'],
        ] as const) {
          const response = await page.request.get(from, { maxRedirects: 0 })
          expect(response.status(), from).toBe(301)
          expect(response.headers()['location'], from).toBe(to)
        }
      })

      await test.step('ADMIN-DASHBOARD-DATA-NAV-041: an anonymous caller gets 404, never a redirect', async () => {
        // A context of its own: the walk's admin session must not reach it
        const anonymous = await playwright.request.newContext({
          baseURL: new URL(page.url()).origin,
        })
        const response = await anonymous.get('/_admin/tables', { maxRedirects: 0 })
        expect(response.status()).toBe(404)
        await anonymous.dispose()
      })

      await test.step('ADMIN-DASHBOARD-DATA-NAV-023: the Design group lists its five pages directly under its label, and the current mark lands on the page being read', async () => {
        await page.goto('/_admin')
        await openGroup(page, 'Design')
        const leaves = page.locator('[data-testid^="data-nav-design-system-"]')
        expect(
          await leaves.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-testid')))
        ).toEqual([...DESIGN_SYSTEM_CHILDREN])
        await expect(page.getByTestId('data-nav-design-system')).toHaveCount(0)
        await page.getByTestId('data-nav-design-system-brand').click()
        await expect(page).toHaveURL('/_admin/design-system/brand')
        await expect(page.getByTestId('data-nav-design-system-brand')).toHaveAttribute(
          'aria-current',
          'page'
        )
        await expect(
          page.locator('[data-testid="admin-sidebar"] [aria-current="page"]')
        ).toHaveCount(1)
      })

      await test.step('ADMIN-DASHBOARD-DATA-NAV-037 + ADMIN-DASHBOARD-DATA-NAV-038: a failure opens its group and is counted on the Runs row, and pressing the label shuts the group with the count beside it', async () => {
        await seedFailedRun(page)
        await page.goto('/_admin/records/contacts')
        await expect(page.getByTestId('data-nav-runs')).toContainText('1')
        const activity = groupToggle(page, 'Activity')
        await expect(activity).toHaveAttribute('aria-expanded', 'true')
        await expect(groupToggle(page, 'People & access')).toHaveAttribute('aria-expanded', 'false')
        await waitForGroupTogglesMounted(page)
        await activity.click()
        await expect(activity).toHaveAttribute('aria-expanded', 'false')
        await expect(page.getByTestId('data-nav-runs')).toBeHidden()
        await expect(activity).toContainText('1')
        await expect(activity).toHaveAccessibleName('Activity')
      })

      await test.step('ADMIN-DASHBOARD-DATA-NAV-021: the build chip collapses on an app that declares no version', async () => {
        await expect(page.getByTestId('sidebar-version')).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-DATA-NAV-020: an app that DOES declare a version gets it, with the v qualifier', async () => {
        await startServerWithSchema({ ...dataNavApp, version: '2.7.1' }, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/_admin')
        const chip = page.getByTestId('sidebar-version')
        await expect(chip).toBeVisible()
        await expect(chip).toHaveText('v2.7.1')
        expect(await chip.ariaSnapshot()).toBe('- text: v2.7.1')
      })

      await test.step('ADMIN-DASHBOARD-DATA-NAV-022: the identity row names the engine under the app, app version first', async () => {
        const reported = await page.request.get('/api/admin/config/version')
        expect(reported.ok(), 'the engine version endpoint did not answer').toBeTruthy()
        const { version: engineVersion } = (await reported.json()) as { version: string }
        expect(engineVersion, 'the fixture cannot tell the two versions apart').not.toBe('2.7.1')
        const head = await page
          .getByTestId('admin-sidebar')
          .getByRole('link', { name: /Console home$/ })
          .innerText()
          .then((text) => text.replaceAll(/\s+/g, ' '))
        expect(head).toContain(`Sovrium v${engineVersion}`)
        expect(head.indexOf('2.7.1')).toBeGreaterThan(-1)
        expect(head.indexOf('2.7.1')).toBeLessThan(head.indexOf('Sovrium v'))
      })

      // ── Story: the sidebar follows what the host declares (-031 .. -036) ──
      {
        await test.step('ADMIN-DASHBOARD-DATA-NAV-031 + ADMIN-DASHBOARD-DATA-NAV-033: an api-only host draws its own rows, and every undeclared feature 404s', async () => {
          await startServerWithSchema(apiOnlyApp, { freshDatabase: true, adminBootstrap: ADMIN })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          await page.goto('/_admin')
          expect(await renderedGroupLabels(page)).toEqual([
            'Data',
            'Audience',
            'People & access',
            'Instance',
            'Developers',
            'Design',
          ])
          for (const path of ['/_admin/runs', '/_admin/submissions/contact', '/_admin/files']) {
            expect((await page.request.get(path, { maxRedirects: 0 })).status(), path).toBe(404)
          }
          expect((await page.request.get('/_admin/api-keys')).status()).toBe(200)
        })

        await test.step('ADMIN-DASHBOARD-DATA-NAV-034: an empty declaration is no declaration', async () => {
          await startServerWithSchema(
            { ...apiOnlyApp, automations: [] },
            { freshDatabase: true, adminBootstrap: ADMIN }
          )
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          expect((await page.request.get('/_admin/runs', { maxRedirects: 0 })).status()).toBe(404)
        })

        await test.step('ADMIN-DASHBOARD-DATA-NAV-035: the system assistant alone draws no Conversations row', async () => {
          await startServerWithSchema(apiOnlyApp, {
            freshDatabase: true,
            adminBootstrap: ADMIN,
            env: { AI_PROVIDER: 'openai', AI_MODEL: 'gpt-4o-mini' },
          })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          await page.goto('/_admin')
          expect(await renderedTopLevelRows(page)).not.toContain('data-nav-conversations')
          expect(
            (await page.request.get('/_admin/conversations', { maxRedirects: 0 })).status()
          ).toBe(404)
        })

        await test.step('ADMIN-DASHBOARD-DATA-NAV-032: a CRM-shaped host draws exactly what it declares', async () => {
          await startServerWithSchema(crmApp, { freshDatabase: true, adminBootstrap: ADMIN })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          await page.goto('/_admin')
          const rows = await renderedTopLevelRows(page)
          expect(rows).toContain('data-nav-connections')
          for (const absent of ['data-nav-links', 'data-nav-decisions', 'data-nav-api-keys']) {
            expect(rows).not.toContain(absent)
          }
        })

        await test.step('ADMIN-DASHBOARD-DATA-NAV-036: a host storing nothing has no Data group, no Access, an untabbed Analytics, and its own Footprint page', async () => {
          await startServerWithSchema(authOnlyApp, { freshDatabase: true, adminBootstrap: ADMIN })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          await page.goto('/_admin')
          expect(await renderedGroupLabels(page)).toEqual([
            'Audience',
            'People & access',
            'Instance',
            'Developers',
            'Design',
          ])
          expect(
            (await page.request.get('/_admin/organisation', { maxRedirects: 0 })).status()
          ).toBe(404)
          await page.goto('/_admin/analytics')
          await expect(page.getByRole('heading', { level: 1 })).toHaveText('Analytics')
          await expect(page.getByRole('tablist')).toHaveCount(0)
          await openGroup(page, 'Instance')
          await page.getByTestId('data-nav-footprint').click()
          await expect(page).toHaveURL('/_admin/footprint')
          await expect(page.getByRole('region', { name: 'Measured' })).toBeVisible()
        })
      }

      // ── Story: ADMIN-DASHBOARD-DATA-NAV-REGRESSION-2 ──
      {
        await test.step('ADMIN-DASHBOARD-DATA-NAV-REGRESSION-2: the console language is chosen on the profile page and composed by the server', async () => {
          await startServerWithSchema(dataNavLanguagesApp, {
            freshDatabase: true,
            adminBootstrap: ADMIN,
          })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          await page.goto('/_admin')
        })

        await test.step('ADMIN-DASHBOARD-DATA-NAV-027: no language control in the aside; it is on the profile page', async () => {
          await expect(
            page.locator('[data-testid="admin-sidebar"] [data-testid="language-switcher"]')
          ).toHaveCount(0)
          await expect(page.getByTestId('language-switcher')).toHaveCount(0)
          await page.goto('/_admin/profile')
          await expect(
            page.getByTestId('profile-language').locator(CONSOLE_LANGUAGE_SELECT)
          ).toBeVisible()
        })

        await test.step('ADMIN-DASHBOARD-DATA-NAV-028: saving Français makes the SERVER compose the console in French', async () => {
          await saveConsoleLanguage(page, 'en-US')
          const before = await (await page.request.get('/_admin')).text()
          expect(before).toContain('lang="en-US"')

          await page.goto('/_admin/profile')
          await saveConsoleLanguage(page, 'fr-FR')

          const after = await (await page.request.get('/_admin')).text()
          expect(after).toContain('lang="fr-FR"')
          expect(after).toContain('Personnes')
          expect(after).toContain('Activité')

          const nextSurface = await (await page.request.get('/_admin/organisation')).text()
          expect(nextSurface).toContain('lang="fr-FR"')
          expect(nextSurface).toContain('Personnes')
        })

        await test.step('ADMIN-DASHBOARD-DATA-NAV-029: no raw $t: token reaches the rendered console in French', async () => {
          for (const surface of ['/_admin', '/_admin/profile', '/_admin/organisation'] as const) {
            const served = await (await page.request.get(surface)).text()
            expect(served).toContain('lang="fr-FR"')
            expect(served).not.toContain('$t:')
          }
          expect(await (await page.request.get('/_admin')).text()).toContain('Sovrium')

          await page.goto('/_admin/profile')
          await saveConsoleLanguage(page, 'en-US')
          expect(await (await page.request.get('/_admin')).text()).toContain('lang="en-US"')
        })

        await test.step('ADMIN-DASHBOARD-DATA-NAV-042: every tab is titled with the host app’s name, then the page, in the operator’s language', async () => {
          const english = await (await page.request.get('/_admin/records/contacts')).text()
          expect(english).toContain('<title>Admin Dashboard Data Nav App — Records</title>')
          expect(english).not.toContain('$app.')
          await page.goto('/_admin/users')
          await expect(page).toHaveTitle('Admin Dashboard Data Nav App — Users')

          await page.goto('/_admin/profile')
          await saveConsoleLanguage(page, 'fr-FR')
          const french = await (await page.request.get('/_admin/users')).text()
          expect(french).toContain('<title>Admin Dashboard Data Nav App — Utilisateurs</title>')
          expect(french).not.toContain('$app.')
        })
      }

      // ── Story: ADMIN-DASHBOARD-DATA-NAV-HEADINGS-REGRESSION ──
      {
        await test.step('ADMIN-DASHBOARD-DATA-NAV-HEADINGS-REGRESSION: an operator moving across the console meets one consistent heading outline, starting at h1 on every page', async () => {
          await startServerWithSchema(dataNavApp, { freshDatabase: true, adminBootstrap: ADMIN })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
        })

        await test.step('ADMIN-DASHBOARD-DATA-NAV-015: the console pages each expose one h1 titled for the page', async () => {
          for (const [path, title] of [
            ['/_admin', 'Overview'],
            ['/_admin/users', 'Users'],
            ['/_admin/runs', 'Runs'],
            ['/_admin/analytics', 'Analytics'],
          ] as const) {
            await page.goto(path)
            const h1 = page.getByRole('heading', { level: 1 })
            await expect(h1).toHaveCount(1)
            await expect(h1).toHaveText(title)
          }
        })

        await test.step('ADMIN-DASHBOARD-DATA-NAV-016: Profile and GDPR start at h1 too', async () => {
          for (const [path, title, heading] of [
            ['/_admin/profile', /profile/i, 'My profile'],
            ['/_admin/gdpr', /data|gdpr/i, 'My data'],
          ] as const) {
            await page.goto(path)
            await expect(page).toHaveTitle(title)
            const h1 = page.getByRole('heading', { level: 1 })
            await expect(h1).toHaveCount(1)
            await expect(h1).toHaveText(heading)
          }
        })

        await test.step('the Developer pages, already at h1, are unchanged', async () => {
          await page.goto('/_admin/api')
          await expect(page.getByRole('heading', { name: 'API', level: 1 })).toBeVisible()
        })
      }

      // ── Story: ADMIN-DASHBOARD-DATA-NAV-030 (table labels) ──
      await test.step('ADMIN-DASHBOARD-DATA-NAV-030: the Records list names each table by its plural label, else its name made readable, while its link and test id keep the identifier', async () => {
        await startServerWithSchema(labelledTablesApp, {
          adminBootstrap: ADMIN,
          freshDatabase: true,
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/_admin/records/clients')
        await waitForSidebarDisclosuresMounted(page)
        const invoiceLines = page.getByTestId('data-nav-records-invoice_lines')
        await expect(invoiceLines).toHaveText('Lignes de facture')
        await expect(invoiceLines).toHaveAttribute('href', '/_admin/records/invoice_lines')
        await expect(page.getByTestId('data-nav-records-payment_terms')).toHaveText(
          'Condition de paiement'
        )
        await expect(page.getByTestId('data-nav-records-clients')).toHaveText('Clients')
        await expect(page.getByTestId('data-nav-records-site_visits')).toHaveText('Site visits')
        await invoiceLines.click()
        await expect(page).toHaveURL('/_admin/records/invoice_lines')
      })

      // ── Story: ADMIN-DASHBOARD-DATA-NAV-043 (the crumb names the table) ──
      await test.step('ADMIN-DASHBOARD-DATA-NAV-043: the breadcrumb names the open table by the same label as the Records list, never by its identifier', async () => {
        const currentCrumb = page.locator('[data-slot="breadcrumb-page"][aria-current="page"]')
        for (const [table, label] of [
          ['invoice_lines', 'Lignes de facture'],
          ['clients', 'Clients'],
          ['site_visits', 'Site visits'],
        ] as const) {
          await page.goto(`/_admin/records/${table}`)
          await expect(currentCrumb, table).toHaveText(label)
        }
      })

      // ── Story: ADMIN-DASHBOARD-DATA-NAV-046 (Records opens on records) ──
      await test.step('ADMIN-DASHBOARD-DATA-NAV-046: the bare Records address passes over the empty tables before the first that holds a record', async () => {
        // Clients is first in the list's order and empty; Condition de paiement holds a record
        await executeQuery('INSERT INTO payment_terms (days) VALUES (30)')
        await page.goto('/_admin/records')
        await expect(page).toHaveURL('/_admin/records/payment_terms')
        await expect(page.getByTestId('data-nav-records')).toHaveAttribute('aria-current', 'page')
      })

      // ── Story: ADMIN-DASHBOARD-DATA-NAV-044 (the current row past the fold) ──
      await test.step('ADMIN-DASHBOARD-DATA-NAV-044: on a laptop screen the current sidebar row is inside the sidebar’s view on arrival, past the fold of a long Records list, without scrolling the page', async () => {
        await page.setViewportSize({ width: 1280, height: 800 })
        await startServerWithSchema(longRecordsApp, { adminBootstrap: ADMIN, freshDatabase: true })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto('/_admin/records/warehouses')
        const row = page.getByTestId('data-nav-records-warehouses')
        await expect(row).toHaveAttribute('aria-current', 'page')
        await expect
          .poll(() => rowInSidebarView(row), { message: 'the current sidebar row' })
          .toBe('in view')
        expect(await page.evaluate(() => window.scrollY)).toBe(0)
      })

      await test.step('ADMIN-DASHBOARD-DATA-NAV-045: a table named through a $t: key reads in the operator’s saved console language — in the Records list, the breadcrumb and the grid’s name', async () => {
        // GIVEN: an operator app in English and French whose `site_visits` table
        // names its collection through a translation key — « Site visits » in
        // English, « Visites » in French
        await startServerWithSchema(bilingualLabelledTablesApp, {
          freshDatabase: true,
          adminBootstrap: ADMIN,
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })

        const currentCrumb = page.locator('[data-slot="breadcrumb-page"][aria-current="page"]')
        const readTableNames = async (expected: string, other: string): Promise<void> => {
          await page.goto('/_admin/records/site_visits')
          await waitForSidebarDisclosuresMounted(page)

          // THEN: the Records list row reads the label in that language
          const row = page.getByTestId('data-nav-records-site_visits')
          await expect(row).toHaveAttribute('aria-current', 'page')
          await expect(row).toHaveText(expected)

          // AND: the breadcrumb's current crumb reads the same words
          await expect(currentCrumb).toHaveText(expected)

          // AND: the grid is named after the table in that language — never by
          // its identifier, a raw key, or the other language's words
          const grid = page.getByRole('grid').first()
          await expect(grid).toHaveAccessibleName(new RegExp(expected))
          await expect(grid).not.toHaveAccessibleName(new RegExp(`site_visits|${other}|\\$t:`))
        }

        // WHEN: the operator saves French on their account
        const savedFr = await page.request.post('/api/auth/update-user', {
          data: { language: 'fr' },
        })
        expect(savedFr.status()).toBe(200)

        // THEN: the table reads « Visites » everywhere the console names it
        await readTableNames('Visites', 'Site visits')

        // WHEN: the operator switches back to English
        const savedEn = await page.request.post('/api/auth/update-user', {
          data: { language: 'en' },
        })
        expect(savedEn.status()).toBe(200)

        // THEN: the same table reads « Site visits »
        await readTableNames('Site visits', 'Visites')
      })
    }
  )
})

/**
 * ONE HEADING HIERARCHY: EXACTLY ONE `h1` per console page, and it is the page
 * title; sections below it are `h2`, sub-sections `h3`, no level skipped.
 * A page whose outline starts at `h2` reads as a fragment of some larger
 * document to a screen-reader user (WCAG 1.3.1).
 */
test.describe('US-ADMIN-CONSOLE-DASHBOARD-DATA-NAV: every console page has exactly one h1, and it is the page title', () => {
  test(
    'ADMIN-DASHBOARD-DATA-NAV-015: each console page exposes exactly one h1 carrying the page title',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin of the kitchen-sink host
      await startServerWithSchema(dataNavApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN/THEN: each page is visited in turn. The heading is asserted by TEXT,
      // never by visibility: on a data surface the `h1` is `sr-only` — a 1px
      // clip that `toBeVisible()` reports as visible — so a visibility check
      // would assert nothing. The landing page's heading is its NAME, Overview;
      // the greeting is the line beneath it.
      const pages: ReadonlyArray<readonly [string, string]> = [
        ['/_admin', 'Overview'],
        ['/_admin/organisation', 'Access'],
        ['/_admin/users', 'Users'],
        ['/_admin/connections', 'Connections'],
        ['/_admin/runs', 'Runs'],
        ['/_admin/analytics', 'Analytics'],
        ['/_admin/links', 'Links'],
        ['/_admin/audit-log', 'Audit log'],
      ]

      for (const [path, title] of pages) {
        await page.goto(path)
        const h1 = page.getByRole('heading', { level: 1 })
        await expect(h1).toHaveCount(1)
        await expect(h1).toHaveText(title)
      }

      // AND: the greeting under it names the reader, substituted in the
      // browser — so the post-hydration string is the stable expectation
      const landing = await page.goto('/_admin')
      const greeting = page.getByTestId('welcome-greeting').locator('xpath=following-sibling::p[1]')
      await expect(greeting).toHaveText(`Welcome, ${ADMIN.name}. Start with what needs you.`)

      // AND: what the SERVER sent for the greeting names nobody — a name
      // resolved in a session-less SSR pass would be one caller's identity
      // baked into a document another caller can be served
      const body = (await landing?.text()) ?? ''
      expect(
        body,
        'the server rendered the operator’s name into the landing greeting'
      ).not.toContain(ADMIN.name)
      expect(body, 'the greeting’s fallback is absent from the first response').toContain('Welcome')

      // AND: the French twin carries the same optional segment
      const templates = JSON.parse(
        (await greeting.getAttribute('data-translations')) ?? '{}'
      ) as Record<string, string>
      expect(templates['en']).toBe('Welcome[, $session.name]. Start with what needs you.')
      expect(templates['fr']).toBe('Bienvenue[, $session.name]. Commence par ce qui t’attend.')
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-NAV-016: the Profile and GDPR pages start their outline at h1, not h3',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the console
      await startServerWithSchema(dataNavApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN/THEN: both pages open on a page header whose `h1` names the PAGE
      // — My profile, My data — and the operator's name is a line of the
      // identity card below it, not the page's title.
      for (const [path, title, heading] of [
        ['/_admin/profile', /profile/i, 'My profile'],
        ['/_admin/gdpr', /data|gdpr/i, 'My data'],
      ] as const) {
        await page.goto(path)
        await expect(page).toHaveTitle(title)
        const h1 = page.getByRole('heading', { level: 1 })
        await expect(h1).toHaveCount(1)
        await expect(h1).toHaveText(heading)
        await expect(page.getByRole('heading', { name: ADMIN.name })).toHaveCount(0)

        // AND: no level is skipped between the page title and the card headings
        const h3Count = await page.getByRole('heading', { level: 3 }).count()
        if (h3Count > 0) {
          await expect(page.getByRole('heading', { level: 2 })).not.toHaveCount(0)
        }
      }
    }
  )
})

/**
 * An operator app written with English identifiers and a French interface.
 * `invoice_lines` names its collection through a `$t:` key, `payment_terms`
 * declares only a singular `label`, and `clients` and `site_visits` declare
 * neither, so the one sidebar list carries all three fallback cases
 * (`labelPlural` → `label` → the name made readable). `site_visits` is the
 * snake_case case: made readable it reads « Site visits », and a list that
 * merely capitalised would print « Site_visits ». Separate from `dataNavApp`:
 * declaring `languages` changes what every test booting it renders.
 */
const labelledTablesApp = {
  name: 'admin-dashboard-data-nav-labels-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  languages: {
    default: 'fr',
    supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const }],
    translations: { fr: { 'tables.invoiceLines.other': 'Lignes de facture' } },
  },
  tables: [
    {
      name: 'invoice_lines',
      labelPlural: '$t:tables.invoiceLines.other',
      fields: [{ name: 'description', type: 'single-line-text' as const }],
    },
    {
      name: 'payment_terms',
      label: 'Condition de paiement',
      fields: [{ name: 'days', type: 'integer' as const }],
    },
    { name: 'clients', fields: [{ name: 'company', type: 'single-line-text' as const }] },
    { name: 'site_visits', fields: [{ name: 'visited_on', type: 'date' as const }] },
  ],
}

/**
 * An operator app in English AND French whose `site_visits` table names its
 * collection through a translation key — « Site visits » in English, « Visites »
 * in French — beside a `clients` table with no label, so the Records list has a
 * second row. English is the default, so a console that resolved the key
 * against the app default instead of the operator's saved language reads
 * « Site visits » to a French operator.
 */
const bilingualLabelledTablesApp = {
  name: 'admin-dashboard-data-nav-bilingual-labels-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
    ],
    translations: {
      en: { 'table.site_visits.many': 'Site visits' },
      fr: { 'table.site_visits.many': 'Visites' },
    },
  },
  tables: [
    {
      name: 'site_visits',
      labelPlural: '$t:table.site_visits.many',
      fields: [{ name: 'visited_on', type: 'date' as const }],
    },
    { name: 'clients', fields: [{ name: 'company', type: 'single-line-text' as const }] },
  ],
}

test.describe('US-ADMIN-CONSOLE-DASHBOARD-DATA-NAV: the sidebar names a table the way the app names it to people', () => {
  test(
    'ADMIN-DASHBOARD-DATA-NAV-030: the Records list names each table by its plural label, else its name made readable, while its link and test id keep the identifier',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin of the French operator app, its four tables declaring
      // a plural label, a singular label only, and no label at all (twice)
      await startServerWithSchema(labelledTablesApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens a table's grid, which auto-expands the Records list
      await page.goto('/_admin/records/clients')
      await waitForSidebarDisclosuresMounted(page)

      // THEN: the labelled table's row reads its resolved plural label
      const invoiceLines = page.getByTestId('data-nav-records-invoice_lines')
      await expect(invoiceLines).toHaveText('Lignes de facture')

      // AND: the row still links to the table by its identifier
      await expect(invoiceLines).toHaveAttribute('href', '/_admin/records/invoice_lines')

      // AND: a table with only `label` falls back to it rather than to its name
      await expect(page.getByTestId('data-nav-records-payment_terms')).toHaveText(
        'Condition de paiement'
      )

      // AND: a table with neither reads its name made readable — capitalised,
      // its underscores as spaces — while its link keeps the identifier
      await expect(page.getByTestId('data-nav-records-clients')).toHaveText('Clients')
      const siteVisits = page.getByTestId('data-nav-records-site_visits')
      await expect(siteVisits).toHaveText('Site visits')
      await expect(siteVisits).toHaveAttribute('href', '/_admin/records/site_visits')

      // AND: no identifier and no raw translation key reaches the list
      const records = page.locator('[data-testid^="data-nav-records-"]')
      await expect(records).toHaveCount(4)
      await expect(
        records.filter({ hasText: /invoice_lines|payment_terms|site_visits|\$t:/ })
      ).toHaveCount(0)

      // WHEN: the admin follows the labelled row
      await invoiceLines.click()

      // THEN: that table's grid opens, and the row is the current one
      await expect(page).toHaveURL('/_admin/records/invoice_lines')
      await expect(page.getByTestId('data-nav-records-invoice_lines')).toHaveAttribute(
        'aria-current',
        'page'
      )
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-NAV-043: the breadcrumb names the open table by the same label as the Records list, never by its identifier',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin of the French operator app, whose tables declare a
      // plural label, a singular label only, or nothing at all
      await startServerWithSchema(labelledTablesApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // The shell header's trail: its last crumb is the page the operator is on,
      // `aria-current="page"` and not a link.
      const currentCrumb = page.locator('[data-slot="breadcrumb-page"][aria-current="page"]')

      for (const [table, label] of [
        ['invoice_lines', 'Lignes de facture'],
        ['payment_terms', 'Condition de paiement'],
        ['clients', 'Clients'],
        ['site_visits', 'Site visits'],
      ] as const) {
        // WHEN: the admin opens the table's grid by its identifier
        await page.goto(`/_admin/records/${table}`)
        await waitForSidebarDisclosuresMounted(page)

        // CONTROL: the sidebar row for that table is the current one, and it
        // already reads the label (ADMIN-DASHBOARD-DATA-NAV-030)
        const row = page.getByTestId(`data-nav-records-${table}`)
        await expect(row).toHaveAttribute('aria-current', 'page')
        await expect(row).toHaveText(label)

        // THEN: the breadcrumb's current crumb reads that same label
        await expect(currentCrumb, table).toHaveCount(1)
        await expect(currentCrumb, table).toHaveText(label)

        // AND: no crumb prints the identifier or a raw translation key
        // (a case-sensitive pattern: `clients` must not pass for `Clients`)
        const crumbs = page.locator('[data-slot="breadcrumb-page"], [data-slot="breadcrumb-link"]')
        await expect(crumbs.filter({ hasText: new RegExp(`${table}|\\$t:`) }), table).toHaveCount(0)
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-NAV-044: on a laptop screen the current sidebar row is inside the sidebar’s view on arrival, even past the fold of a long Records list, without scrolling the page',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: An admin signed into the console on a laptop screen, for an app
      // declaring enough tables that the Records list alone runs past the
      // sidebar's fold, as a real operator's does
      await page.setViewportSize({ width: 1280, height: 800 })
      await startServerWithSchema(longRecordsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // ─── WHAT IN VIEW MEANS ───
      //
      // The current row is the one element that answers "where am I", so a long sidebar
      // never leaves it below its fold or under the pinned account footer.
      //
      // The row is read in view when its centre is inside the box of its
      // nearest scrolling ancestor AND the topmost element at that centre is
      // the row itself — the second half is what catches a row painted under a
      // pinned footer, which the first half alone would call visible. A sidebar
      // that does not overflow answers `no scrolling sidebar region`, so the
      // criterion cannot pass on a fixture too short to test it.

      // WHEN: The last table's records are opened by their address — a deep
      // link, the way a bookmark or a teammate's message arrives
      await page.goto('/_admin/records/warehouses')
      const row = page.getByTestId('data-nav-records-warehouses')
      await expect(row).toHaveAttribute('aria-current', 'page')

      // THEN: The current row is inside the sidebar's view, uncovered
      await expect
        .poll(() => rowInSidebarView(row), { message: 'the current sidebar row' })
        .toBe('in view')

      // AND: Bringing it there scrolled the sidebar, never the page itself
      expect(await page.evaluate(() => window.scrollY)).toBe(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-NAV-045: a table named through a $t: key reads in the operator’s saved console language — in the Records list, the breadcrumb and the grid’s name',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an operator app in English and French whose `site_visits` table
      // names its collection through a translation key — « Site visits » in
      // English, « Visites » in French
      await startServerWithSchema(bilingualLabelledTablesApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      const currentCrumb = page.locator('[data-slot="breadcrumb-page"][aria-current="page"]')
      const readTableNames = async (expected: string, other: string): Promise<void> => {
        await page.goto('/_admin/records/site_visits')
        await waitForSidebarDisclosuresMounted(page)

        // THEN: the Records list row reads the label in that language
        const row = page.getByTestId('data-nav-records-site_visits')
        await expect(row).toHaveAttribute('aria-current', 'page')
        await expect(row).toHaveText(expected)

        // AND: the breadcrumb's current crumb reads the same words
        await expect(currentCrumb).toHaveText(expected)

        // AND: the grid is named after the table in that language — never by
        // its identifier, a raw key, or the other language's words
        const grid = page.getByRole('grid').first()
        await expect(grid).toHaveAccessibleName(new RegExp(expected))
        await expect(grid).not.toHaveAccessibleName(new RegExp(`site_visits|${other}|\\$t:`))
      }

      // WHEN: the operator saves French on their account
      const savedFr = await page.request.post('/api/auth/update-user', {
        data: { language: 'fr' },
      })
      expect(savedFr.status()).toBe(200)

      // THEN: the table reads « Visites » everywhere the console names it
      await readTableNames('Visites', 'Site visits')

      // WHEN: the operator switches back to English
      const savedEn = await page.request.post('/api/auth/update-user', {
        data: { language: 'en' },
      })
      expect(savedEn.status()).toBe(200)

      // THEN: the same table reads « Site visits »
      await readTableNames('Site visits', 'Visites')
    }
  )
})

// DEC-1689 point 15: the bare Records address opens on records, so an empty first table
// is passed over for the first one that holds some.
const landingApp = {
  name: 'admin-dashboard-data-nav-landing-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'corrections',
      labelPlural: 'Corrections',
      fields: [{ name: 'reason', type: 'single-line-text' as const }],
    },
    {
      name: 'movements',
      labelPlural: 'Stock movements',
      fields: [{ name: 'reference', type: 'single-line-text' as const }],
    },
    {
      name: 'products',
      labelPlural: 'Products',
      fields: [{ name: 'sku', type: 'single-line-text' as const }],
    },
  ],
}

test.describe('US-ADMIN-CONSOLE-DASHBOARD-DATA-NAV: Records opens on records', () => {
  test(
    'ADMIN-DASHBOARD-DATA-NAV-046: the bare Records address opens the first table, in the list’s order, that holds a record, passing over the empty tables before it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: an admin on a host whose first table, Corrections, is empty,
      // while Stock movements and Products hold records
      await startServerWithSchema(landingApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await executeQuery("INSERT INTO movements (reference) VALUES ('MV-001'), ('MV-002')")
      await executeQuery("INSERT INTO products (sku) VALUES ('TEA-ASM-250')")

      // WHEN: the admin opens Records
      await page.goto('/_admin/records')

      // THEN: it lands on Stock movements, the first table holding a record,
      // and shows them
      await expect(page).toHaveURL('/_admin/records/movements')
      await expect(page.getByText('MV-001', { exact: true })).toBeVisible()

      // AND: the Records row is current through the redirect
      await expect(page.getByTestId('data-nav-records')).toHaveAttribute('aria-current', 'page')
    }
  )
})
