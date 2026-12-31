/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { heldSourceAutomation, startHeldSource, type HeldSource } from './_held-source'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext, Locator, Page, Request } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for regions mode: in-app navigation shows the destination as soon
 * as it can, and a write redraws only the regions that read what it changed.
 *
 * Source story: docs/user-stories/as-developer/pages/data-loading/regions-mode.md
 *   → US-PAGES-DATA-LOADING-REGIONS-MODE
 * Decision: DEC-1673 and its amendments 1 to 4 (ADR-067 D8, ADR-068 D5)
 *
 * The wire, as DEC-1673 fixes it. A region is drawn with
 * `data-sovrium-region="<16 base64url characters>"`. After a write the page
 * sends ONE request for its own address with `X-Sovrium-Partial: regions` and
 * `X-Sovrium-Tables: <the receipt's tables>`; the answer echoes
 * `X-Sovrium-Partial: regions` and holds the concerned regions' elements. A
 * region may also be asked by its id (`X-Sovrium-Regions: <ids>`). The ask is
 * made in headers only: an address carrying it in its query is answered the
 * page (011). The criteria that ask on their own send those headers from the
 * reader's page (`fetch`, with her session) or from the second reader's request
 * context, never through `page.request`, where a custom header drops the
 * session.
 *
 * 009 to 011 hold the header-only ask (DEC-1673 amendment 3). 008 is the criterion the read cache
 * must hold: a regions answer asked after a write has been answered always holds that write.
 *
 * What the criteria observe (DEC-1673 amendment 1):
 *   - 001 counts no statements. A banner or a footer is the page's own
 *     (drawn outside its main region), not a frame shared by the app: a page
 *     drawing one answers no content-only partial and loads as a
 *     document, so on every page that does answer one, everything read is
 *     shown and there is no frame read to drop. What the reader is owed is
 *     the other half: such a page reached in place, with its own banner.
 *   - 002 follows a link, as a reader does: a content-only answer sent in
 *     parts is worth nothing if the browser waits for its last byte before it
 *     shows anything.
 *   - 004 holds the rule the page applies to its main region: text
 *     typed and not saved defers the redraw. A region is the bound element
 *     itself (the list), never the container around it.
 *   - 006 speaks of the regions' own markup: the page's data block is keyed by
 *     the GETs its reader may send, which name her tables by design.
 *
 * 012 holds DEC-1775 point 3. "That panel alone" is read off the one answer the tab gets: none of
 * the sections drawn outside the tab set is in it. A count of statements cannot say it: the server
 * keeps the answers of the sections already drawn (DEC-1671), so a whole page drawn again costs the
 * database nothing. The regression walks it on its one boot.
 *
 * 013 (DEC-1775 amendment A1): since a tab set that is an address is one
 * region, a write from inside its open panel draws the whole tab set again. The
 * reader keeps her tab, her focus and her scroll. The regression walks it on
 * its one boot, after the steps that count the seeded projects.
 *
 * 014 to 018 (DEC-1673 amendment 4): a dialog, a sheet or an alert dialog is
 * drawn on the document's body, and the part it was opened from waits while it
 * is open. The regression walks them on its one boot after 013, `member` being
 * Théo; 014, 015, 016 and 018 each move the first project's stage on, and 017
 * adds two projects.
 *
 * Boots: the workshop, in process, once per criterion and once for the
 * regression.
 */

// ─── The workshop ───────────────────────────────────────────────────────────

const ADMIN = { email: 'ines.morel@atelier-nord.example', password: 'Admin123!', name: 'Ines' }
const MEMBER = { email: 'theo.martin@atelier-nord.example', password: 'Member123!', name: 'Theo' }
const DESK = 'desk@atelier-nord.example'

const PROJECTS = ['Oak kitchen', 'Walnut library'] as const
const SUPPLIERS = [
  { name: 'Scierie Dubois', city: 'Épinal' },
  { name: 'Quincaillerie Lenoir', city: 'Roubaix' },
] as const

/** Margins only admins may read: five-digit figures found nowhere else. */
const COSTINGS = [
  { title: 'Oak kitchen costing', margin: 37_481, assignee: MEMBER.email },
  { title: 'Walnut library costing', margin: 52_913, assignee: DESK },
  { title: 'Ash stool costing', margin: 44_207, assignee: ADMIN.email },
] as const

/** The ledger only admins may read. */
const LEDGER = ['Timber invoice 2026-114', 'Hardware invoice 2026-115'] as const

const FORECAST_ROWS = [{ label: 'Next week: 3 deliveries' }] as const

const OPEN = { read: 'authenticated', create: 'authenticated', update: 'authenticated' } as const

const meta = (title: string) => ({ lang: 'en-GB', title, description: `${title} of the workshop` })

const projectsList = (testId: string) => ({
  type: 'list' as const,
  props: { 'data-testid': testId },
  dataSource: { table: 'projects', sort: [{ field: 'name', direction: 'asc' as const }] },
  children: [{ type: 'text' as const, content: '$record.name' }],
})

/** The projects, each with a line to jot a note on: a region holding text fields. */
const projectsWithNotes = (testId: string) => ({
  ...projectsList(testId),
  children: [
    { type: 'text' as const, content: '$record.name' },
    { type: 'input' as const, props: { type: 'text', name: 'note', placeholder: 'Note' } },
  ],
})

const addButton = (label: string, name: string) => ({
  type: 'button' as const,
  content: label,
  action: {
    type: 'fetch' as const,
    method: 'POST' as const,
    url: '/api/tables/projects/records',
    body: { name },
    onSuccess: { type: 'toast' as const, message: `${name} added` },
  },
})

/** A button opening the dialog that holds the « Note a call » form, and that dialog. */
const noteCallDialog = (id: string) =>
  [
    {
      type: 'button' as const,
      content: 'Note a call',
      action: { action: 'openDialog' as const, component: id },
    },
    {
      type: 'dialog' as const,
      props: { id, title: 'Note a call' },
      formRef: 'note-call',
    },
  ] as const

/**
 * A joinery workshop. `/desk` has a banner listing suppliers' cities (the
 * page's own, drawn before its main region), the projects, the suppliers, a
 * button adding a project and a link back to `/quick`. `/quick` lists the
 * projects with a note line each, a button adding a project, a second
 * projects list and links to the desk and to the forecast. `/costings` lists costings under a row rule and an
 * admin-only margin. `/accounts` lists the projects and a ledger only admins
 * may read. `/forecast` draws a section read from the held source.
 * `/projects/:id` is one project's own page, with what opens over it: a dialog
 * holding a form, a sheet editing the project and a deletion that asks for its
 * name. `/site-diary` opens the same dialog from a tab set drawn alone.
 */
const workshopApp = (sourceUrl: string) =>
  ({
    name: 'workshop-regions',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        id: 1,
        name: 'projects',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' as const },
          { id: 2, name: 'stage', type: 'single-line-text' as const },
          { id: 3, name: 'site_address', type: 'single-line-text' as const },
        ],
        permissions: OPEN,
      },
      {
        id: 2,
        name: 'suppliers',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' as const },
          { id: 2, name: 'city', type: 'single-line-text' as const },
        ],
        permissions: OPEN,
      },
      {
        id: 3,
        name: 'costings',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' as const },
          { id: 2, name: 'margin', type: 'decimal' as const },
          { id: 3, name: 'assignee', type: 'email' as const },
        ],
        permissions: {
          read: 'authenticated' as const,
          fields: [{ field: 'margin', read: ['admin'] }],
        },
        rowLevelPermissions: {
          read: { when: { field: 'assignee', operator: 'eq', value: '$currentUser.email' } },
        },
      },
      {
        id: 4,
        name: 'ledger',
        fields: [{ id: 1, name: 'entry', type: 'single-line-text' as const }],
        permissions: { read: ['admin'] },
      },
      {
        id: 5,
        name: 'calls',
        fields: [{ id: 1, name: 'notes', type: 'long-text' as const }],
        permissions: OPEN,
      },
    ],
    forms: [
      {
        id: 1,
        name: 'note-call',
        title: 'Note a call',
        submitTo: { table: 'calls' },
        display: { submitLabel: 'Save the call' },
        fields: [{ kind: 'table-field' as const, column: 'notes', required: true }],
        onSuccess: { type: 'toast' as const, message: 'Call noted' },
      },
    ],
    automations: [heldSourceAutomation('forecast-read', sourceUrl)],
    pages: [
      {
        name: 'desk',
        path: '/desk',
        meta: meta('Workshop desk'),
        components: [
          {
            type: 'container' as const,
            element: 'header' as const,
            props: { 'data-testid': 'supplier-banner' },
            children: [
              {
                type: 'list' as const,
                dataSource: { table: 'suppliers' },
                children: [{ type: 'text' as const, content: '$record.city' }],
              },
            ],
          },
          { type: 'text' as const, element: 'h1' as const, content: 'Workshop desk' },
          projectsList('projects-list'),
          {
            type: 'list' as const,
            props: { 'data-testid': 'suppliers-list' },
            dataSource: {
              table: 'suppliers',
              sort: [{ field: 'name', direction: 'asc' as const }],
            },
            children: [{ type: 'text' as const, content: '$record.name' }],
          },
          addButton('Add a spruce shelf', 'Spruce shelf'),
          { type: 'link' as const, props: { href: '/quick' }, content: 'Back to quick add' },
        ],
      },
      {
        name: 'quick',
        path: '/quick',
        meta: meta('Quick add'),
        components: [
          { type: 'text' as const, element: 'h1' as const, content: 'Quick add' },
          projectsWithNotes('quick-list'),
          addButton('Add an ash stool', 'Ash stool'),
          projectsList('recent-list'),
          { type: 'link' as const, props: { href: '/desk' }, content: 'Open the desk' },
          { type: 'link' as const, props: { href: '/forecast' }, content: 'Open the forecast' },
        ],
      },
      {
        name: 'costings',
        path: '/costings',
        meta: meta('Costings'),
        components: [
          { type: 'text' as const, element: 'h1' as const, content: 'Costings' },
          {
            type: 'list' as const,
            props: { 'data-testid': 'costings-list' },
            dataSource: {
              table: 'costings',
              sort: [{ field: 'title', direction: 'asc' as const }],
            },
            children: [
              { type: 'text' as const, content: '$record.title' },
              { type: 'text' as const, content: 'Margin $record.margin' },
            ],
          },
        ],
      },
      {
        name: 'accounts',
        path: '/accounts',
        meta: meta('Accounts'),
        components: [
          { type: 'text' as const, element: 'h1' as const, content: 'Accounts' },
          projectsList('accounts-projects'),
          {
            type: 'list' as const,
            props: { 'data-testid': 'ledger-list' },
            dataSource: {
              table: 'ledger',
              sort: [{ field: 'entry', direction: 'asc' as const }],
            },
            children: [{ type: 'text' as const, content: '$record.entry' }],
          },
        ],
      },
      // A project file: its suppliers above a tab set that is an address, whose
      // Ledger panel lists the ledger (REGIONS-012)
      {
        name: 'project-file',
        path: '/project-file',
        meta: meta('Project file'),
        query: { tab: { default: 'overview', enum: ['overview', 'ledger'] } },
        components: [
          { type: 'text' as const, element: 'h1' as const, content: 'Project file' },
          {
            type: 'list' as const,
            props: { 'data-testid': 'file-suppliers' },
            dataSource: {
              table: 'suppliers',
              sort: [{ field: 'name', direction: 'asc' as const }],
            },
            children: [{ type: 'text' as const, content: '$record.name' }],
          },
          {
            type: 'tabs' as const,
            defaultTab: '$query.tab',
            panels: [
              { id: 'overview', label: 'Overview' },
              { id: 'ledger', label: 'Ledger' },
            ],
            children: [
              {
                type: 'text' as const,
                element: 'p' as const,
                props: { 'data-testid': 'file-overview' },
                content: 'Oak kitchen for the Lefort family, fitting in March.',
              },
              {
                type: 'list' as const,
                props: { 'data-testid': 'file-ledger' },
                dataSource: {
                  table: 'ledger',
                  sort: [{ field: 'entry', direction: 'asc' as const }],
                },
                children: [{ type: 'text' as const, content: '$record.entry' }],
              },
            ],
          },
        ],
      },
      // The project board: a tall brief, then a tab set that is an address whose
      // Projects panel lists the projects beside a button adding one, and a
      // supplier added from outside the tab set (REGIONS-013)
      {
        name: 'project-board',
        path: '/project-board',
        meta: meta('Project board'),
        query: { tab: { default: 'overview', enum: ['overview', 'projects', 'ledger'] } },
        components: [
          { type: 'text' as const, element: 'h1' as const, content: 'Project board' },
          {
            type: 'text' as const,
            element: 'p' as const,
            props: { 'data-testid': 'board-brief', style: 'min-height: 1600px' },
            content: 'Every project of the season, with its ledger beside it.',
          },
          {
            type: 'list' as const,
            props: { 'data-testid': 'board-suppliers' },
            dataSource: {
              table: 'suppliers',
              sort: [{ field: 'name', direction: 'asc' as const }],
            },
            children: [{ type: 'text' as const, content: '$record.name' }],
          },
          {
            type: 'button' as const,
            content: 'Add a timber supplier',
            action: {
              type: 'fetch' as const,
              method: 'POST' as const,
              url: '/api/tables/suppliers/records',
              body: { name: 'Bois du Jura', city: 'Lons-le-Saunier' },
              onSuccess: { type: 'toast' as const, message: 'Bois du Jura added' },
            },
          },
          {
            type: 'tabs' as const,
            defaultTab: '$query.tab',
            panels: [
              { id: 'overview', label: 'Overview' },
              { id: 'projects', label: 'Projects' },
              { id: 'ledger', label: 'Ledger' },
            ],
            children: [
              {
                type: 'text' as const,
                element: 'p' as const,
                content: 'Two kitchens and a library this season.',
              },
              {
                type: 'container' as const,
                children: [
                  projectsList('board-projects'),
                  addButton('Add a cedar bench', 'Cedar bench'),
                ],
              },
              {
                type: 'list' as const,
                props: { 'data-testid': 'board-ledger' },
                dataSource: {
                  table: 'ledger',
                  sort: [{ field: 'entry', direction: 'asc' as const }],
                },
                children: [{ type: 'text' as const, content: '$record.entry' }],
              },
            ],
          },
        ],
      },
      // One project's own page: its stage, the calls noted, and three things that
      // open over it (REGIONS-014 to 016, 018)
      {
        name: 'project',
        path: '/projects/:id',
        meta: meta('Project'),
        dataSource: { table: 'projects', mode: 'single' as const, param: 'id' },
        components: [
          { type: 'text' as const, element: 'h1' as const, content: '$record.name' },
          {
            type: 'text' as const,
            element: 'p' as const,
            props: { 'data-testid': 'project-stage' },
            content: 'Stage: $record.stage',
          },
          {
            type: 'list' as const,
            props: { 'data-testid': 'project-calls' },
            dataSource: { table: 'calls' },
            children: [{ type: 'text' as const, content: '$record.notes' }],
          },
          ...noteCallDialog('project-call'),
          {
            type: 'button' as const,
            content: 'Edit the project',
            action: {
              type: 'navigate' as const,
              path: '/projects/$record.id?record=$record.id&drawer=project-sheet',
            },
          },
          {
            type: 'sheet' as const,
            id: 'project-sheet',
            canEdit: true,
            props: { title: 'Edit the project' },
            dataSource: { table: 'projects' },
            recordFields: [
              { name: 'site_address', type: 'single-line-text' as const, label: 'Site address' },
            ],
          },
          {
            type: 'button' as const,
            content: 'Delete the project',
            interactions: { click: { modal: 'delete-project' } },
          },
          {
            type: 'alert-dialog' as const,
            props: { id: 'delete-project', title: 'Delete this project?' },
            content: 'This cannot be undone.',
            confirmLabel: 'Delete for good',
            confirmText: '$record.name',
            action: {
              type: 'crud' as const,
              operation: 'delete' as const,
              table: 'projects',
            },
          },
        ],
      },
      // The site diary: how many projects there are (the figure that makes the page
      // hear other people's changes), their list, then a tab set that is an address whose
      // open panel lists the projects beside a dialog holding a form (REGIONS-017)
      {
        name: 'site-diary',
        path: '/site-diary',
        meta: meta('Site diary'),
        query: { tab: { default: 'projects', enum: ['projects', 'house-rules'] } },
        components: [
          { type: 'text' as const, element: 'h1' as const, content: 'Site diary' },
          {
            type: 'kpi' as const,
            label: 'Projects',
            dataSource: { table: 'projects' },
            kpiAggregate: { function: 'count' as const },
          },
          projectsList('diary-recent'),
          {
            type: 'tabs' as const,
            defaultTab: '$query.tab',
            panels: [
              { id: 'projects', label: 'Projects' },
              { id: 'house-rules', label: 'House rules' },
            ],
            children: [
              {
                type: 'container' as const,
                children: [projectsList('diary-projects'), ...noteCallDialog('diary-call')],
              },
              {
                type: 'text' as const,
                element: 'p' as const,
                content: 'Sweep the bench before you leave.',
              },
            ],
          },
        ],
      },
      {
        name: 'forecast',
        path: '/forecast',
        meta: meta('Forecast desk'),
        components: [
          { type: 'text' as const, element: 'h1' as const, content: 'Forecast desk' },
          {
            type: 'list' as const,
            props: { 'data-testid': 'forecast-list' },
            dataSource: {
              system: { endpoint: '/api/automations/forecast-read/webhook', rowsKey: 'rows' },
            },
            children: [{ type: 'text' as const, content: '$record.label' }],
          },
        ],
      },
    ],
  }) as const

const sqlText = (value: string): string => `'${value.replaceAll("'", "''")}'`

const SEED = [
  `INSERT INTO projects (name) VALUES ${PROJECTS.map((name) => `(${sqlText(name)})`).join(', ')}`,
  `INSERT INTO suppliers (name, city) VALUES ${SUPPLIERS.map((s) => `(${sqlText(s.name)}, ${sqlText(s.city)})`).join(', ')}`,
  `INSERT INTO costings (title, margin, assignee) VALUES ${COSTINGS.map((c) => `(${sqlText(c.title)}, ${String(c.margin)}, ${sqlText(c.assignee)})`).join(', ')}`,
  `INSERT INTO ledger (entry) VALUES ${LEDGER.map((entry) => `(${sqlText(entry)})`).join(', ')}`,
]

interface WorkshopFixtures {
  readonly startServerWithSchema: (app: ReturnType<typeof workshopApp>) => Promise<unknown>
  readonly executeQuery: ExecuteQueryFn
  readonly createAuthenticatedAdmin: (data: typeof ADMIN) => Promise<unknown>
  readonly createAuthenticatedMember: (data: typeof MEMBER) => Promise<unknown>
}

/**
 * Boot the workshop on `source`, seed it, create Theo (a member) then Ines (an
 * admin), and leave Ines signed in on the test's page and request context.
 */
const bootWorkshop = async (fixtures: WorkshopFixtures, source: HeldSource): Promise<void> => {
  await fixtures.startServerWithSchema(workshopApp(source.url))
  await fixtures.executeQuery(SEED)
  await fixtures.createAuthenticatedMember(MEMBER)
  await fixtures.createAuthenticatedAdmin(ADMIN)
}

// ─── Helpers ────────────────────────────────────────────────────────────────

const REGION_ID = /^[A-Za-z0-9_-]{16}$/

/** The opening tag of the element carrying `data-testid="<testId>"` in `html`. */
const openingTagOf = (html: string, testId: string): string => {
  const tag = new RegExp(`<[a-z][^>]*\\bdata-testid="${testId}"[^>]*>`).exec(html)?.[0]
  expect(tag, `${testId} is in the page`).toBeDefined()
  return tag ?? ''
}

/** The region id the element `testId` carries in `html`. */
const regionIdIn = (html: string, testId: string): string => {
  const id = /\bdata-sovrium-region="([^"]*)"/.exec(openingTagOf(html, testId))?.[1]
  expect(id, `${testId} carries a region id`).toMatch(REGION_ID)
  return id ?? ''
}

/** The element `testId` in `html`, from its opening tag to its closing one. */
const elementIn = (html: string, testId: string): string => {
  const tag = openingTagOf(html, testId)
  const start = html.indexOf(tag)
  const name = /^<([a-z0-9-]+)/.exec(tag)?.[1] ?? 'div'
  let depth = 0
  const pattern = new RegExp(`<(/?)${name}\\b[^>]*>`, 'g')
  pattern.lastIndex = start
  for (let match = pattern.exec(html); match !== null; match = pattern.exec(html)) {
    depth += match[1] === '/' ? -1 : 1
    if (depth === 0) return html.slice(start, match.index + match[0].length)
  }
  return html.slice(start)
}

/** A second request context, signed in as Theo the member. */
const memberRequest = async (
  playwright: {
    readonly request: { newContext: (o: { baseURL: string }) => Promise<APIRequestContext> }
  },
  page: Page
): Promise<APIRequestContext> => {
  await page.goto('/desk')
  const context = await playwright.request.newContext({ baseURL: new URL(page.url()).origin })
  const signedIn = await context.post('/api/auth/sign-in/email', {
    data: { email: MEMBER.email, password: MEMBER.password, rememberMe: false },
  })
  expect(signedIn.status()).toBe(200)
  return context
}

/** What a regions request names: the tables a write changed, or regions by id. */
interface RegionsAsk {
  readonly tables?: string
  readonly regions?: string
}

/** What a page answered a request, as far as these criteria read it. */
interface PageReply {
  readonly status: number
  readonly partial: string | null
  readonly cacheControl: string | null
  readonly body: string
}

const regionsHeaders = (ask: RegionsAsk): Record<string, string> => ({
  'X-Sovrium-Partial': 'regions',
  ...(ask.tables === undefined ? {} : { 'X-Sovrium-Tables': ask.tables }),
  ...(ask.regions === undefined ? {} : { 'X-Sovrium-Regions': ask.regions }),
})

/** Ask `path` for its regions as the reader of `page`, from her page, as a page does. */
const askRegionsFromPage = (page: Page, path: string, ask: RegionsAsk): Promise<PageReply> =>
  page.evaluate(
    async ({ url, headers }) => {
      const response = await fetch(url, { headers, credentials: 'same-origin' })
      return {
        status: response.status,
        partial: response.headers.get('x-sovrium-partial'),
        cacheControl: response.headers.get('cache-control'),
        body: await response.text(),
      }
    },
    { url: path, headers: regionsHeaders(ask) }
  )

/** Ask `path` for its regions from a request context holding its own session. */
const askRegionsAs = async (
  context: APIRequestContext,
  path: string,
  ask: RegionsAsk
): Promise<PageReply> => {
  const response = await context.get(path, { headers: regionsHeaders(ask) })
  return {
    status: response.status(),
    partial: response.headers()['x-sovrium-partial'] ?? null,
    cacheControl: response.headers()['cache-control'] ?? null,
    body: await response.text(),
  }
}

const markDocument = (page: Page) =>
  page.evaluate(() => {
    ;(window as unknown as { __sameDocument?: boolean }).__sameDocument = true
  })

const isSameDocument = (page: Page) =>
  page.evaluate(() => (window as unknown as { __sameDocument?: boolean }).__sameDocument === true)

/** Every page request the browser sends from now on, by the partial it asks for. */
const recordPageRequests = (page: Page) => {
  const regions: Request[] = []
  const contents: Request[] = []
  let documents = 0
  page.on('request', (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) documents += 1
    const partial = request.headers()['x-sovrium-partial']
    if (partial === 'regions') regions.push(request)
    if (partial === 'content') contents.push(request)
  })
  return { regions, contents, documents: () => documents }
}

// ─── Criteria, shared by each @spec and the regression ──────────────────────

/** APP-PAGES-REGIONS-001 */
async function expectNavigationCarriesDestinationBanner(page: Page): Promise<void> {
  await page.goto('/quick')
  await markDocument(page)
  const requests = recordPageRequests(page)
  const banner = page.getByTestId('supplier-banner')
  // GIVEN (control): the quick-add page draws no banner
  await expect(banner).toHaveCount(0)

  // WHEN: Ines follows the link to the desk, which draws its own banner
  await page.getByRole('link', { name: 'Open the desk' }).click()

  // THEN: the desk and its banner are on screen, in the same document
  await expect(page.getByRole('heading', { level: 1, name: 'Workshop desk' })).toBeVisible()
  await expect(banner).toContainText(SUPPLIERS[0].city)
  expect(await isSameDocument(page), 'the desk was loaded as a document').toBe(true)

  // WHEN: she goes back to the quick-add page
  await page.getByRole('link', { name: 'Back to quick add' }).click()

  // THEN: it shows without the desk's banner, still in the same document
  await expect(page.getByRole('heading', { level: 1, name: 'Quick add' })).toBeVisible()
  await expect(banner).toHaveCount(0)
  expect(requests.documents(), 'document loads').toBe(0)
  expect(requests.contents.length, 'content-only requests').toBeGreaterThanOrEqual(2)
}

/** APP-PAGES-REGIONS-002 */
async function expectNavigationShowsDestinationBeforeSlowSection(
  page: Page,
  source: HeldSource
): Promise<void> {
  await page.goto('/quick')
  await markDocument(page)
  const requests = recordPageRequests(page)
  const heading = page.getByRole('heading', { level: 1, name: 'Forecast desk' })
  source.hold()
  const before = source.arrivals()
  try {
    // WHEN: Ines follows the link to the forecast desk while its forecast is held
    await page.getByRole('link', { name: 'Open the forecast' }).click()
    await expect
      .poll(() => source.arrivals() > before, { message: 'the forecast was never read' })
      .toBe(true)
    // THEN: the destination's heading is on screen while the forecast is still held.
    // Bounded below the section read's 8 s deadline (DEC-1672 point 9), past which an
    // answer that is not sent in parts arrives whole with the forecast in error.
    await expect(heading, 'the destination showed while its forecast was held').toBeVisible({
      timeout: 5000,
    })
    await expect(page.getByText(FORECAST_ROWS[0].label)).toHaveCount(0)
    // ... in the same document, from a content-only answer
    expect(await isSameDocument(page), 'the forecast desk was loaded as a document').toBe(true)
    expect(requests.contents.length, 'content-only requests').toBeGreaterThanOrEqual(1)
  } finally {
    source.release()
  }
  // AND: once the forecast answers, it is drawn in its place, still with no document load
  await expect(page.getByTestId('forecast-list')).toContainText(FORECAST_ROWS[0].label)
  expect(requests.documents(), 'document loads').toBe(0)
}

/** APP-PAGES-REGIONS-003 */
async function expectWriteRedrawsOnlyConcernedRegion(page: Page): Promise<void> {
  await page.goto('/desk')
  const projectsRegion = await page.getByTestId('projects-list').getAttribute('data-sovrium-region')
  const suppliersRegion = await page
    .getByTestId('suppliers-list')
    .getAttribute('data-sovrium-region')
  expect(projectsRegion, 'the projects list carries a region id').toMatch(REGION_ID)
  expect(suppliersRegion, 'the suppliers list carries a region id').toMatch(REGION_ID)
  const requests = recordPageRequests(page)

  // WHEN: Ines adds a spruce shelf with the button
  await page.getByRole('button', { name: 'Add a spruce shelf' }).click()

  // THEN: the projects list shows it, redrawn in place
  await expect(page.getByTestId('projects-list')).toContainText('Spruce shelf')
  // ... through one regions request naming the written table
  expect(requests.regions, 'regions requests after the write').toHaveLength(1)
  const asked = requests.regions[0]!
  expect(asked.headers()['x-sovrium-tables']).toBe('projects')
  const answer = await (await asked.response())!.text()
  // ... whose answer holds the projects list and not the suppliers list
  expect(answer).toContain(`data-sovrium-region="${projectsRegion!}"`)
  expect(answer).not.toContain(`data-sovrium-region="${suppliersRegion!}"`)
  expect(answer).not.toContain(SUPPLIERS[0].name)
  // ... with no full partial and no document load
  expect(requests.contents, 'content-only requests after the write').toHaveLength(0)
  expect(requests.documents(), 'document loads after the write').toBe(0)
}

/** APP-PAGES-REGIONS-004 */
async function expectRegionWithUnsavedTextDeferred(page: Page): Promise<void> {
  await page.goto('/quick')
  const quickList = page.getByTestId('quick-list')
  const note = quickList.getByPlaceholder('Note').first()
  // GIVEN (control): the projects list draws a note line per project
  await expect(quickList.getByPlaceholder('Note')).toHaveCount(PROJECTS.length)

  // WHEN: Ines jots a note in the list, then adds a project with the button
  await note.fill('Check the grain before cutting')
  await page.getByRole('button', { name: 'Add an ash stool' }).click()

  // THEN: the other list shows the new project (the refresh happened) ...
  await expect(page.getByTestId('recent-list')).toContainText('Ash stool')
  // ... while the list holding her note is not redrawn, and says so
  await expect(quickList).toHaveAttribute('data-refresh-deferred', 'true')
  await expect(note).toHaveValue('Check the grain before cutting')
  await expect(quickList).not.toContainText('Ash stool')

  // WHEN: she clears her note and leaves the field
  await note.fill('')
  await note.blur()

  // THEN: the list is redrawn with the new project
  await expect(quickList).toContainText('Ash stool')
  await expect(quickList).not.toHaveAttribute('data-refresh-deferred', 'true')
}

/** APP-PAGES-REGIONS-005 */
async function expectOtherReaderAnswerLoadsDocument(
  page: Page,
  signOut: () => Promise<void>,
  signIn: (data: { readonly email: string; readonly password: string }) => Promise<unknown>
): Promise<void> {
  await page.goto('/desk')
  await expect(page.getByTestId('projects-list')).toHaveAttribute('data-sovrium-region', REGION_ID)
  // GIVEN: the browser's session changes behind the page: Ines signs out, Theo signs in
  await signOut()
  await signIn({ email: MEMBER.email, password: MEMBER.password })
  const requests = recordPageRequests(page)

  // WHEN: the button on Ines's page adds a project
  await page.getByRole('button', { name: 'Add a spruce shelf' }).click()

  // THEN: no region drawn for Theo is swapped into Ines's page: the address loads whole
  await expect.poll(requests.documents, { message: 'document loads after the write' }).toBe(1)
  await expect(page.getByRole('heading', { level: 1, name: 'Workshop desk' })).toBeVisible()
  await expect(page.getByTestId('projects-list')).toContainText('Spruce shelf')
}

/** APP-PAGES-REGIONS-006 */
async function expectOpaqueStableRegionIds(page: Page, member: APIRequestContext): Promise<void> {
  const first = await (await page.request.get('/desk')).text()
  const second = await (await page.request.get('/desk')).text()
  const partial = await (await page.request.get('/desk?_partial=1')).text()
  const theirs = await (await member.get('/desk')).text()
  for (const testId of ['projects-list', 'suppliers-list'] as const) {
    const id = regionIdIn(first, testId)
    // THEN: the same id in every render, in the content-only answer and for another reader
    expect(regionIdIn(second, testId), `${testId} in a second render`).toBe(id)
    expect(regionIdIn(partial, testId), `${testId} in the content-only answer`).toBe(id)
    expect(regionIdIn(theirs, testId), `${testId} for Theo`).toBe(id)
    // ... naming nothing
    for (const word of ['projects', 'suppliers', 'desk', 'name', 'city']) {
      expect(id.toLowerCase(), `${testId}'s id names "${word}"`).not.toContain(word)
    }
  }
  // AND: no region says which tables it reads, in any attribute but the author's own test id
  const regionTags = [...first.matchAll(/<[a-z][^>]*\bdata-sovrium-region="[^"]*"[^>]*>/g)].map(
    (match) => match[0].replace(/\sdata-testid="[^"]*"/, '')
  )
  expect(regionTags.length, 'the page draws regions').toBeGreaterThanOrEqual(2)
  for (const tag of regionTags) {
    expect(tag).not.toMatch(/projects|suppliers/)
  }
}

/** APP-PAGES-REGIONS-007 */
async function expectRegionAnswerShowsOnlyWhatFullPageShows(
  page: Page,
  member: APIRequestContext
): Promise<void> {
  // GIVEN: Theo's full costings page, and the costings region asked alone
  const fullPage = await (await member.get('/costings')).text()
  const id = regionIdIn(fullPage, 'costings-list')
  const answer = await askRegionsAs(member, '/costings', { regions: id })
  expect(answer.status).toBe(200)
  expect(answer.partial).toBe('regions')
  const region = answer.body
  // THEN: the answer is that region exactly as his full page draws it
  expect(region).toContain(elementIn(fullPage, 'costings-list'))
  // ... his own row, never a row his rule hides, never the admin-only margin
  expect(region).toContain(COSTINGS[0].title)
  expect(region).not.toContain(COSTINGS[1].title)
  for (const costing of COSTINGS) {
    expect(region).not.toContain(String(costing.margin))
    expect(region).not.toContain(costing.margin.toLocaleString('en-GB'))
  }
  // AND (control): Ines's answer for the same region carries her margin
  const hers = await askRegionsFromPage(page, '/costings', { regions: id })
  expect(hers.partial).toBe('regions')
  expect(hers.body).toContain(COSTINGS[2].title)
  expect(hers.body).toMatch(/44,?207/)
}

/** APP-PAGES-REGIONS-008 */
async function expectRegionAnswerNeverOlderThanLastWrite(
  page: Page,
  member: APIRequestContext
): Promise<void> {
  const projectsRegions = async (): Promise<string> => {
    const answer = await askRegionsFromPage(page, '/desk', { tables: 'projects' })
    expect(answer.status).toBe(200)
    expect(answer.partial).toBe('regions')
    return answer.body
  }
  // GIVEN: Ines's desk has answered its projects region twice, so an answer of
  // it exists to be kept, and neither holds the benches to come
  const first = await projectsRegions()
  expect(first).toContain(PROJECTS[0])
  expect(first).not.toContain('Pine bench')
  expect(await projectsRegions()).toBe(first)

  // WHEN: Theo adds a project, and his write is answered
  const theirs = await member.post('/api/tables/projects/records', {
    data: { fields: { name: 'Pine bench' } },
  })
  expect(theirs.status()).toBe(201)

  // THEN: the very next regions answer for Ines holds it
  expect(await projectsRegions()).toContain('Pine bench')

  // WHEN: Ines adds one herself
  const hers = await page.request.post('/api/tables/projects/records', {
    data: { fields: { name: 'Elm bench' } },
  })
  expect(hers.status()).toBe(201)

  // THEN: the very next regions answer holds both
  const last = await projectsRegions()
  expect(last).toContain('Pine bench')
  expect(last).toContain('Elm bench')
}

/** APP-PAGES-REGIONS-009 */
async function expectOnlyPartsReadingReadableTables(
  page: Page,
  member: APIRequestContext
): Promise<void> {
  // GIVEN (control): Ines, an admin, is answered the ledger when she names it
  const hers = await askRegionsFromPage(page, '/accounts', { tables: 'ledger' })
  expect(hers.status).toBe(200)
  expect(hers.body).toContain(LEDGER[0])
  // ... and Theo, a member, is answered the projects when he names them
  const projects = await askRegionsAs(member, '/accounts', { tables: 'projects' })
  expect(projects.status).toBe(200)
  expect(projects.partial).toBe('regions')
  expect(projects.body).toContain(PROJECTS[0])

  // WHEN: Theo names the ledger beside the projects
  const both = await askRegionsAs(member, '/accounts', { tables: 'ledger,projects' })

  // THEN: he is answered what naming the projects alone answers
  expect(both).toEqual(projects)
  for (const entry of LEDGER) expect(both.body).not.toContain(entry)

  // WHEN: he names the ledger alone, then a table the app does not have
  const ledger = await askRegionsAs(member, '/accounts', { tables: 'ledger' })
  const unknown = await askRegionsAs(member, '/accounts', { tables: 'timesheets' })

  // THEN: both are answered alike
  expect(ledger).toEqual(unknown)
}

/** APP-PAGES-REGIONS-010 */
async function expectNoReadableTableDrawsNothing(
  page: Page,
  member: APIRequestContext
): Promise<void> {
  // GIVEN (control): the same request holds a part when Theo names a table he reads
  const projects = await askRegionsAs(member, '/accounts', { tables: 'projects' })
  expect(projects.status).toBe(200)
  expect(projects.body).toContain(PROJECTS[0])

  // WHEN: he names only the ledger, which he may not read
  const ledger = await askRegionsAs(member, '/accounts', { tables: 'ledger' })

  // THEN: nothing is drawn, and the answer is his alone
  expect(ledger.status).toBe(204)
  expect(ledger.body).toBe('')
  expect(ledger.partial).toBe('regions')
  expect(ledger.cacheControl).toBe('private, no-store')

  // AND: the same holds for Ines naming a table the app does not have
  const hers = await askRegionsFromPage(page, '/accounts', { tables: 'timesheets' })
  expect(hers.status).toBe(204)
  expect(hers.body).toBe('')
  expect(hers.cacheControl).toBe('private, no-store')
}

/** APP-PAGES-REGIONS-011 */
async function expectQueryFormAnswersThePage(page: Page): Promise<void> {
  // GIVEN (control): asked in headers, the desk answers its projects list alone
  const asked = await askRegionsFromPage(page, '/desk', { tables: 'projects' })
  expect(asked.status).toBe(200)
  expect(asked.partial).toBe('regions')
  expect(asked.body).not.toContain('<h1')

  // WHEN: the same words are put in the address instead
  const answer = await page.request.get('/desk?_partial=regions&_tables=projects')

  // THEN: the desk answers its whole page, as for any other address of it
  expect(answer.status()).toBe(200)
  expect(answer.headers()['x-sovrium-partial']).toBeUndefined()
  const html = await answer.text()
  expect(html).toMatch(/<html[\s>]/)
  expect(html).toContain('Workshop desk')
  expect(html).toContain(SUPPLIERS[0].name)
}

/** APP-PAGES-REGIONS-012 */
const expectOpeningTabAsksForItsPanelOnly = async (page: Page): Promise<void> => {
  // GIVEN: Ines has the project file open on its Overview tab, its suppliers drawn above
  await page.goto('/project-file')
  await expect(page.getByTestId('file-overview')).toBeVisible()
  await expect(page.getByTestId('file-suppliers')).toContainText(SUPPLIERS[0].name)
  const sent: Request[] = []
  page.on('request', (request) => {
    if (['fetch', 'xhr', 'document'].includes(request.resourceType())) sent.push(request)
  })

  // WHEN: she opens the Ledger tab
  await page.getByRole('tab', { name: 'Ledger' }).click()

  // THEN: the ledger shows, and the suppliers drawn before are still there
  await expect(page.getByTestId('file-ledger')).toContainText(LEDGER[0])
  await expect(page.getByTestId('file-suppliers')).toContainText(SUPPLIERS[0].name)

  // AND: it took one request, whose answer carries the Ledger panel and nothing
  // of the page outside the tab set
  expect(sent, 'opening one tab took more than one request').toHaveLength(1)
  const answer = await (await sent[0]?.response())?.text()
  expect(answer, 'the tab was answered nothing').toContain(LEDGER[0])
  expect(
    answer,
    'opening the tab drew the whole page again: its answer carries the suppliers drawn outside the tab set'
  ).not.toContain(SUPPLIERS[0].name)
}

/** APP-PAGES-REGIONS-013 */
const expectWriteInTabSetKeepsTabFocusAndScroll = async (page: Page): Promise<void> => {
  // GIVEN: Ines has the project board open and has moved to its Projects tab
  await page.goto('/project-board')
  await markDocument(page)
  await page.getByRole('tab', { name: 'Projects' }).click()
  const projects = page.getByTestId('board-projects')
  await expect(projects).toContainText(PROJECTS[0])
  const add = page.getByRole('button', { name: 'Add a cedar bench' })
  await add.scrollIntoViewIfNeeded()
  const scrolled = await page.evaluate(() => window.scrollY)
  expect(scrolled, 'the button is below the brief: the page had to scroll').toBeGreaterThan(0)
  const requests = recordPageRequests(page)

  // WHEN: she adds a cedar bench with the button in the Projects panel
  await add.click()

  // THEN: the projects list shows it
  await expect(projects).toContainText('Cedar bench')
  // ... the Projects tab is still the open one, its panel still shown
  await expect(page.getByRole('tab', { name: 'Projects' })).toHaveAttribute('aria-selected', 'true')
  await expect(projects).toBeVisible()
  // ... the focus is still on the button she pressed, and the page has not scrolled
  await expect(page.getByRole('button', { name: 'Add a cedar bench' })).toBeFocused()
  expect(await page.evaluate(() => window.scrollY), 'the write moved her scroll').toBe(scrolled)
  // ... through one regions request, which carries neither the closed Ledger panel
  // nor the suppliers drawn outside the tab set
  expect(requests.regions, 'regions requests after the write').toHaveLength(1)
  const answer = await (await requests.regions[0]!.response())!.text()
  expect(answer).toContain('Cedar bench')
  expect(answer, 'the closed Ledger panel was drawn again').not.toContain(LEDGER[0])
  expect(answer, 'the suppliers outside the tab set were drawn again').not.toContain(
    SUPPLIERS[0].name
  )
  expect(requests.contents, 'content-only requests after the write').toHaveLength(0)
  expect(requests.documents(), 'document loads after the write').toBe(0)

  // WHEN: she adds a supplier from outside the tab set
  await page.getByRole('button', { name: 'Add a timber supplier' }).click()

  // THEN: the suppliers show it, and the tab set, which reads no supplier, is not drawn again
  await expect(page.getByTestId('board-suppliers')).toContainText('Bois du Jura')
  expect(requests.regions, 'regions requests after the two writes').toHaveLength(2)
  const second = await (await requests.regions[1]!.response())!.text()
  expect(second).toContain('Bois du Jura')
  expect(second, 'a write to the suppliers drew the tab set again').not.toContain('Cedar bench')
  await expect(page.getByRole('tab', { name: 'Projects' })).toHaveAttribute('aria-selected', 'true')
  expect(await isSameDocument(page), 'the page was reloaded').toBe(true)
}

/** Another person adds a project, from his own desk. */
const addProject = async (other: APIRequestContext, name: string): Promise<void> => {
  const added = await other.post('/api/tables/projects/records', { data: { fields: { name } } })
  expect(added.status()).toBe(201)
}

/** Another person changes the project whose page Ines has open, from his own desk. */
const moveProjectToStage = async (other: APIRequestContext, stage: string): Promise<void> => {
  const edited = await other.patch('/api/tables/projects/records/1', {
    data: { fields: { stage } },
  })
  expect(edited.ok(), `the change was refused: ${String(edited.status())}`).toBe(true)
}

/**
 * Open the page of the first project as Ines, once it hears other people's
 * changes: a first change by Théo shows on it, with nothing open over it.
 */
const openProjectPage = async (page: Page, other: APIRequestContext): Promise<void> => {
  await page.goto('/projects/1')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(PROJECTS[0])
  await moveProjectToStage(other, 'Drawings')
  await expect(page.getByTestId('project-stage')).toHaveText('Stage: Drawings')
  await markDocument(page)
}

/**
 * Wait until a change made elsewhere has reached the page: `region` says it is
 * waiting, or has been drawn again with `text`. Which of the two is what the
 * criteria below then check.
 */
const expectChangeReached = async (region: Locator, text: string): Promise<void> => {
  await expect
    .poll(
      async () =>
        (await region.getAttribute('data-refresh-deferred')) === 'true' ||
        ((await region.textContent()) ?? '').includes(text),
      { message: 'the change never reached the page' }
    )
    .toBe(true)
}

const NOTES = 'Mrs Lefort wants the island 20 cm longer, call her back on Monday'

/** APP-PAGES-REGIONS-014 */
async function expectFormDialogOutlivesPageRefresh(
  page: Page,
  other: APIRequestContext
): Promise<void> {
  await openProjectPage(page, other)
  const main = page.locator('#main-content')
  const requests = recordPageRequests(page)

  // WHEN: Ines notes a call in the dialog, and Théo moves the project on meanwhile
  await page.getByRole('button', { name: 'Note a call' }).click()
  const dialog = page.getByRole('dialog', { name: 'Note a call' })
  await dialog.getByRole('textbox', { name: 'Notes' }).fill(NOTES)
  await moveProjectToStage(other, 'Cutting')
  await expectChangeReached(main, 'Stage: Cutting')

  // THEN: the dialog is still open with all she typed, and the page waits
  await expect(dialog, 'the refresh closed the dialog she was typing in').toBeVisible()
  await expect(dialog.getByRole('textbox', { name: 'Notes' })).toHaveValue(NOTES)
  await expect(main).toHaveAttribute('data-refresh-deferred', 'true')

  // WHEN: she closes the dialog without saving
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()

  // THEN: the page shows the project as it now is, in the same document
  await expect(page.getByTestId('project-stage')).toHaveText('Stage: Cutting')
  await expect(main).not.toHaveAttribute('data-refresh-deferred', 'true')
  expect(requests.documents(), 'document loads').toBe(0)
  expect(await isSameDocument(page), 'the page was reloaded').toBe(true)
}

/** APP-PAGES-REGIONS-015 */
async function expectRecordSheetOutlivesPageRefresh(
  page: Page,
  other: APIRequestContext
): Promise<void> {
  await openProjectPage(page, other)
  const main = page.locator('#main-content')

  // WHEN: Ines changes the address in the project's sheet, and Théo moves the
  // project on before she saves
  await page.getByRole('button', { name: 'Edit the project' }).click()
  const sheet = page.getByRole('dialog', { name: 'Edit the project' })
  const address = sheet.getByRole('textbox', { name: 'Site address' })
  await expect(address).toBeEditable()
  await markDocument(page)
  await address.fill('14 rue des Tanneurs Rêveurs, Lille')
  await moveProjectToStage(other, 'Assembly')
  await expectChangeReached(main, 'Stage: Assembly')

  // THEN: the sheet still holds the address she typed, and the page waits
  await expect(address, 'the refresh erased what she typed in the sheet').toHaveValue(
    '14 rue des Tanneurs Rêveurs, Lille'
  )
  await expect(main).toHaveAttribute('data-refresh-deferred', 'true')

  // WHEN: she saves and closes the sheet
  await sheet.getByRole('button', { name: 'Save' }).click()
  await expect(sheet).toBeHidden()

  // THEN: the page shows Théo's change, and the project holds both
  await expect(page.getByTestId('project-stage')).toHaveText('Stage: Assembly')
  await expect(main).not.toHaveAttribute('data-refresh-deferred', 'true')
  const saved = await (await other.get('/api/tables/projects/records/1')).text()
  expect(saved).toContain('14 rue des Tanneurs Rêveurs, Lille')
  expect(saved).toContain('Assembly')
  expect(await isSameDocument(page), 'the page was reloaded').toBe(true)
}

/** APP-PAGES-REGIONS-016 */
async function expectTypedConfirmationOutlivesPageRefresh(
  page: Page,
  other: APIRequestContext
): Promise<void> {
  await openProjectPage(page, other)
  const main = page.locator('#main-content')

  // WHEN: Ines has typed the project's name to delete it, and Théo moves it on
  await page.getByRole('button', { name: 'Delete the project' }).click()
  const question = page.getByRole('alertdialog', { name: 'Delete this project?' })
  await question.getByRole('textbox').fill(PROJECTS[0])
  await moveProjectToStage(other, 'Varnish')
  await expectChangeReached(main, 'Stage: Varnish')

  // THEN: the question is still open, the name still typed, and the page waits
  await expect(question, 'the refresh closed the question she was answering').toBeVisible()
  await expect(question.getByRole('textbox')).toHaveValue(PROJECTS[0])
  await expect(question.getByRole('button', { name: 'Delete for good' })).toBeEnabled()
  await expect(main).toHaveAttribute('data-refresh-deferred', 'true')

  // WHEN: she thinks better of it
  await question.getByRole('button', { name: 'Cancel' }).click()
  await expect(question).toBeHidden()

  // THEN: the page shows the project as it now is, in the same document
  await expect(page.getByTestId('project-stage')).toHaveText('Stage: Varnish')
  await expect(main).not.toHaveAttribute('data-refresh-deferred', 'true')
  expect(await isSameDocument(page), 'the page was reloaded').toBe(true)
}

/** APP-PAGES-REGIONS-017 */
async function expectDialogOutlivesRegionRefresh(
  page: Page,
  other: APIRequestContext
): Promise<void> {
  // GIVEN: Ines has the site diary open: the projects, then a tab set whose open
  // panel lists them too, beside the button that notes a call
  await page.goto('/site-diary')
  const outside = page.getByTestId('diary-recent')
  const inside = page.getByTestId('diary-projects')
  await expect(inside).toContainText(PROJECTS[0])
  // (control) a project Théo adds shows in both lists while nothing is open
  await addProject(other, 'Cherry staircase')
  await expect(outside).toContainText('Cherry staircase')
  await expect(inside).toContainText('Cherry staircase')
  await markDocument(page)
  const tabSet = page.locator('[data-sovrium-region]').filter({ has: inside }).first()

  // WHEN: she notes a call in the tab set's dialog, and Théo adds a project
  await page.getByRole('button', { name: 'Note a call' }).click()
  const dialog = page.getByRole('dialog', { name: 'Note a call' })
  await dialog.getByRole('textbox', { name: 'Notes' }).fill(NOTES)
  await addProject(other, 'Larch pergola')

  // THEN: the list outside the tab set shows it: nothing opened from it is open ...
  await expect(outside).toContainText('Larch pergola')
  // ... the dialog is still open with all she typed, and only the tab set waits
  await expect(dialog, 'the refresh closed the dialog she was typing in').toBeVisible()
  await expect(dialog.getByRole('textbox', { name: 'Notes' })).toHaveValue(NOTES)
  await expect(tabSet).toHaveAttribute('data-refresh-deferred', 'true')
  await expect(inside).not.toContainText('Larch pergola')

  // WHEN: she closes the dialog without saving
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()

  // THEN: the tab set shows the new project too, in the same document
  await expect(inside).toContainText('Larch pergola')
  await expect(page.locator('[data-refresh-deferred="true"]')).toHaveCount(0)
  expect(await isSameDocument(page), 'the page was reloaded').toBe(true)
}

/** APP-PAGES-REGIONS-018 */
async function expectSavingDialogDrawsWhatWaited(
  page: Page,
  other: APIRequestContext
): Promise<void> {
  await openProjectPage(page, other)
  const main = page.locator('#main-content')
  const requests = recordPageRequests(page)

  // WHEN: Théo moves the project on while Ines notes a call, and she saves it
  await page.getByRole('button', { name: 'Note a call' }).click()
  const dialog = page.getByRole('dialog', { name: 'Note a call' })
  await dialog.getByRole('textbox', { name: 'Notes' }).fill('Handles in brushed brass')
  await moveProjectToStage(other, 'Fitting')
  await expectChangeReached(main, 'Stage: Fitting')
  await expect(dialog, 'the refresh closed the dialog before she could save').toBeVisible()
  await dialog.getByRole('button', { name: 'Save the call' }).click()

  // THEN: the dialog closes, and the page shows her call and Théo's change
  await expect(dialog).toBeHidden()
  await expect(page.getByTestId('project-calls')).toContainText('Handles in brushed brass')
  await expect(page.getByTestId('project-stage')).toHaveText('Stage: Fitting')
  await expect(page.locator('[data-refresh-deferred="true"]')).toHaveCount(0)
  expect(requests.documents(), 'document loads after the save').toBe(0)
}

// ─── Specs ──────────────────────────────────────────────────────────────────

test.describe('US-PAGES-DATA-LOADING-REGIONS-MODE: In-app navigation shows the destination as soon as it can, and a write redraws only the regions that read what it changed', () => {
  let source: HeldSource

  test.beforeEach(async () => {
    source = await startHeldSource(FORECAST_ROWS)
  })

  test.afterEach(async () => {
    source.release()
    await source.close()
  })

  test(
    'APP-PAGES-REGIONS-001: following an in-app link to a page that draws its own banner shows that page and its banner in the same document, and leaving it removes the banner',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the workshop, whose desk draws a banner of its own and whose quick-add page draws none
      await bootWorkshop(
        {
          startServerWithSchema,
          executeQuery,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
        },
        source
      )

      // WHEN: Ines follows a link to the desk, then back
      // THEN: each page shows in the same document, the banner with the desk only
      await expectNavigationCarriesDestinationBanner(page)
    }
  )

  test(
    'APP-PAGES-REGIONS-002: following an in-app link to a page whose section is slow shows the destination, in the same document, before that section has been read',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the forecast desk, its forecast read from a source the test holds
      await bootWorkshop(
        {
          startServerWithSchema,
          executeQuery,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
        },
        source
      )

      // WHEN: Ines follows the link to it while the forecast is held
      // THEN: the destination is on screen, in the same document, before the forecast
      await expectNavigationShowsDestinationBeforeSlowSection(page, source)
    }
  )

  test(
    'APP-PAGES-REGIONS-003: after a button adds a record, the list of that table updates through one regions request whose answer holds that list alone, never the list of another table, with no document load',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the desk, its projects and suppliers lists drawn by the server
      await bootWorkshop(
        {
          startServerWithSchema,
          executeQuery,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
        },
        source
      )

      // WHEN: Ines adds a project with the button
      // THEN: one regions request redraws the projects list alone, with no document load
      await expectWriteRedrawsOnlyConcernedRegion(page)
    }
  )

  test(
    'APP-PAGES-REGIONS-004: a region holding text the reader typed and has not saved is not redrawn until she clears it, and meanwhile says its refresh is deferred, while the other regions are redrawn',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the quick-add page, whose projects list draws a note line per project
      await bootWorkshop(
        {
          startServerWithSchema,
          executeQuery,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
        },
        source
      )

      // WHEN: Ines jots a note in the list, then adds a project
      // THEN: the list holding her note waits until she clears it; the other list is redrawn
      await expectRegionWithUnsavedTextDeferred(page)
    }
  )

  test(
    'APP-PAGES-REGIONS-005: a region answer drawn for another reader than the page was drawn for is never swapped in: the page loads the address as a whole document',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      signOut,
    }) => {
      // GIVEN: Ines's desk, after which the browser's session becomes Theo's
      await bootWorkshop(
        {
          startServerWithSchema,
          executeQuery,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
        },
        source
      )

      // WHEN: the button on her page adds a project
      // THEN: the address loads as a whole document instead of a swap
      await expectOtherReaderAnswerLoadsDocument(page, signOut, signIn)
    }
  )

  test(
    'APP-PAGES-REGIONS-006: each server-drawn region carries an opaque id, the same in every render and for every reader, and nothing a region carries says which tables it reads',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      playwright,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the desk, read by Ines and by Theo
      await bootWorkshop(
        {
          startServerWithSchema,
          executeQuery,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
        },
        source
      )
      const member = await memberRequest(playwright, page)

      // WHEN: the desk is drawn twice, as content only, and for Theo
      // THEN: each region's id is the same everywhere, and names nothing
      await expectOpaqueStableRegionIds(page, member)
      await member.dispose()
    }
  )

  test(
    'APP-PAGES-REGIONS-007: a region answer shows a member exactly what her full page shows in that region: no field and no row she may not read',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      playwright,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the costings page, under a row rule and an admin-only margin
      await bootWorkshop(
        {
          startServerWithSchema,
          executeQuery,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
        },
        source
      )
      const member = await memberRequest(playwright, page)

      // WHEN: Theo asks for the costings region alone
      // THEN: it is what his full page draws there: his row, no margin
      await expectRegionAnswerShowsOnlyWhatFullPageShows(page, member)
      await member.dispose()
    }
  )

  // The criterion the read cache must hold (DEC-1673 amendment 2, point 21).
  test(
    'APP-PAGES-REGIONS-008: a regions answer asked once a write has been answered always holds that write, the reader’s own or another person’s',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      playwright,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the desk, read by Ines; Theo at his own desk
      await bootWorkshop(
        {
          startServerWithSchema,
          executeQuery,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
        },
        source
      )
      const member = await memberRequest(playwright, page)

      // WHEN: a project is added by Theo, then by Ines, each after her region was answered
      // THEN: the next regions answer holds each write
      await expectRegionAnswerNeverOlderThanLastWrite(page, member)
      await member.dispose()
    }
  )

  test(
    'APP-PAGES-REGIONS-009: a reader gets only the parts that read tables she may read: a table she may not read, named in a regions request, counts as no table',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      playwright,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the accounts page, listing the projects and a ledger only admins may read
      await bootWorkshop(
        {
          startServerWithSchema,
          executeQuery,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
        },
        source
      )
      const member = await memberRequest(playwright, page)

      // WHEN: Theo names the ledger, beside the projects and alone
      // THEN: he is answered as if he had not named it
      await expectOnlyPartsReadingReadableTables(page, member)
      await member.dispose()
    }
  )

  test(
    'APP-PAGES-REGIONS-010: a regions request naming no table its reader may read draws nothing: an empty answer, kept by no cache',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      playwright,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the accounts page, read by Theo, who may not read its ledger
      await bootWorkshop(
        {
          startServerWithSchema,
          executeQuery,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
        },
        source
      )
      const member = await memberRequest(playwright, page)

      // WHEN: he names the ledger alone
      // THEN: the answer is empty, and his alone
      await expectNoReadableTableDrawsNothing(page, member)
      await member.dispose()
    }
  )

  test(
    'APP-PAGES-REGIONS-011: a page asked for its regions in its address, not in headers, answers the whole page',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the desk, open in Ines's browser
      await bootWorkshop(
        {
          startServerWithSchema,
          executeQuery,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
        },
        source
      )
      await page.goto('/desk')

      // WHEN: the regions ask is written in the address
      // THEN: the desk answers its whole page
      await expectQueryFormAnswersThePage(page)
    }
  )

  // DEC-1775 point 3: opening a tab asks for its panel alone.
  test(
    'APP-PAGES-REGIONS-012: opening a tab of a tab set that is an address shows its panel through one request, whose answer carries that panel alone and none of the sections drawn outside the tab set',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the workshop, Ines (an admin) signed in
      await bootWorkshop(
        {
          startServerWithSchema,
          executeQuery,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
        },
        source
      )
      // WHEN: she opens the Ledger tab of the project file
      // THEN: the ledger shows through one request carrying that panel alone
      await expectOpeningTabAsksForItsPanelOnly(page)
    }
  )

  // DEC-1775 point 3, amendment A1: a write inside a tab set that is one region.
  test(
    'APP-PAGES-REGIONS-013: a write from inside an open tab of a tab set that is an address shows in its list through one request, keeps that tab open, the focus on the control pressed and the scroll where it was, and a write to a table the tab set does not read leaves the tab set as it is',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the workshop, Ines (an admin) signed in
      await bootWorkshop(
        {
          startServerWithSchema,
          executeQuery,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
        },
        source
      )
      // WHEN: on the project board's Projects tab, she adds a bench, then a supplier
      // THEN: the bench shows, the tab, focus and scroll stay, one request each, no reload
      await expectWriteInTabSetKeepsTabFocusAndScroll(page)
    }
  )

  // What is open over the page is drawn on the document's body, outside the part it
  // was opened from: a refresh of that part must wait for it all the same.
  test(
    'APP-PAGES-REGIONS-014: a page whose own record changes while a dialog holding a form is open over it keeps that dialog open with all that was typed, says its refresh is deferred, and shows the change once the dialog is closed',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      playwright,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: one project’s page open in front of Ines, hearing changes; Théo at his own desk
      await bootWorkshop(
        {
          startServerWithSchema,
          executeQuery,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
        },
        source
      )
      const theo = await memberRequest(playwright, page)
      // WHEN: she types in the « Note a call » dialog while Théo changes the project
      // THEN: the dialog and her words stay, then the page shows the change on closing
      await expectFormDialogOutlivesPageRefresh(page, theo)
      await theo.dispose()
    }
  )

  test(
    'APP-PAGES-REGIONS-015: a page whose own record changes while its sheet is being edited keeps what was typed in the sheet, and shows the change once the sheet is saved, both changes kept',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      playwright,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: one project’s page open in front of Ines, hearing changes; Théo at his own desk
      await bootWorkshop(
        {
          startServerWithSchema,
          executeQuery,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
        },
        source
      )
      const theo = await memberRequest(playwright, page)
      // WHEN: she changes a field in the project’s sheet while Théo changes another
      // THEN: her text stays, then the page shows his change and the project holds both
      await expectRecordSheetOutlivesPageRefresh(page, theo)
      await theo.dispose()
    }
  )

  test(
    'APP-PAGES-REGIONS-016: a page whose own record changes while a question asking for a typed name is open over it keeps that question open with the name typed, and shows the change once it is cancelled',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      playwright,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: one project’s page open in front of Ines, hearing changes; Théo at his own desk
      await bootWorkshop(
        {
          startServerWithSchema,
          executeQuery,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
        },
        source
      )
      const theo = await memberRequest(playwright, page)
      // WHEN: she is answering the deletion’s question when Théo changes the project
      // THEN: the question and the name stay, then the page shows the change on cancelling
      await expectTypedConfirmationOutlivesPageRefresh(page, theo)
      await theo.dispose()
    }
  )

  test(
    'APP-PAGES-REGIONS-017: a region refreshed alone waits while a dialog opened from it is open, keeping what was typed in it, while the other regions are redrawn, and is redrawn once the dialog is closed',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      playwright,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the site diary open in front of Ines; Théo at his own desk
      await bootWorkshop(
        {
          startServerWithSchema,
          executeQuery,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
        },
        source
      )
      const theo = await memberRequest(playwright, page)
      // WHEN: she types in a dialog opened from the tab set while Théo adds a project
      // THEN: the tab set alone waits, and shows the project once the dialog is closed
      await expectDialogOutlivesRegionRefresh(page, theo)
      await theo.dispose()
    }
  )

  test(
    'APP-PAGES-REGIONS-018: saving the form of a dialog a refresh waited for closes the dialog and shows both what was saved and the change that waited, with no document load',
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      playwright,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // GIVEN: one project’s page open in front of Ines, hearing changes; Théo at his own desk
      await bootWorkshop(
        {
          startServerWithSchema,
          executeQuery,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
        },
        source
      )
      const theo = await memberRequest(playwright, page)
      // WHEN: she saves the call she was noting when Théo changed the project
      // THEN: the dialog closes, and the page shows her call and his change
      await expectSavingDialogDrawsWhatWaited(page, theo)
      await theo.dispose()
    }
  )

  test(
    "APP-PAGES-REGIONS-REGRESSION: a workshop's desk redraws only what a write changed, for its reader only, and its pages are reached in place, each as soon as it can show",
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      playwright,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      signOut,
    }) => {
      // One boot serves every step
      await bootWorkshop(
        {
          startServerWithSchema,
          executeQuery,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
        },
        source
      )
      const member = await memberRequest(playwright, page)

      await test.step('APP-PAGES-REGIONS-001: a page with its own banner is reached in place', async () => {
        await expectNavigationCarriesDestinationBanner(page)
      })

      await test.step('APP-PAGES-REGIONS-002: a followed link shows the destination before its slow section', async () => {
        await expectNavigationShowsDestinationBeforeSlowSection(page, source)
      })

      await test.step('APP-PAGES-REGIONS-006: region ids are opaque and stable', async () => {
        await expectOpaqueStableRegionIds(page, member)
      })

      await test.step('APP-PAGES-REGIONS-007: a region answer shows only what the full page shows', async () => {
        await expectRegionAnswerShowsOnlyWhatFullPageShows(page, member)
      })

      await test.step('APP-PAGES-REGIONS-009: a reader gets only the parts that read tables she may read', async () => {
        await expectOnlyPartsReadingReadableTables(page, member)
      })

      await test.step('APP-PAGES-REGIONS-010: a request naming no readable table draws nothing', async () => {
        await expectNoReadableTableDrawsNothing(page, member)
      })

      await test.step('APP-PAGES-REGIONS-011: the regions ask in an address answers the whole page', async () => {
        await expectQueryFormAnswersThePage(page)
      })

      await test.step('APP-PAGES-REGIONS-012: opening a tab asks for its panel alone', async () => {
        await expectOpeningTabAsksForItsPanelOnly(page)
      })

      // 004 before 003: its control counts one note line per seeded project, and 003 adds one
      await test.step('APP-PAGES-REGIONS-004: a region holding unsaved text waits', async () => {
        await expectRegionWithUnsavedTextDeferred(page)
      })

      await test.step('APP-PAGES-REGIONS-003: a write redraws only the concerned region', async () => {
        await expectWriteRedrawsOnlyConcernedRegion(page)
      })

      // After 004 and 003, whose controls count the seeded projects
      await test.step('APP-PAGES-REGIONS-008: a regions answer is never older than the last write', async () => {
        await expectRegionAnswerNeverOlderThanLastWrite(page, member)
      })

      // After 008: it adds a project, and 004, 003 and 008 count the seeded ones
      await test.step('APP-PAGES-REGIONS-013: a write inside an addressed tab set keeps its tab, focus and scroll', async () => {
        await expectWriteInTabSetKeepsTabFocusAndScroll(page)
      })

      await test.step('APP-PAGES-REGIONS-014: a form dialog open over the page outlives its refresh', async () => {
        await expectFormDialogOutlivesPageRefresh(page, member)
      })

      await test.step('APP-PAGES-REGIONS-015: what is typed in a record sheet outlives the page’s refresh', async () => {
        await expectRecordSheetOutlivesPageRefresh(page, member)
      })

      await test.step('APP-PAGES-REGIONS-016: a question asking for a typed name outlives the page’s refresh', async () => {
        await expectTypedConfirmationOutlivesPageRefresh(page, member)
      })

      await test.step('APP-PAGES-REGIONS-017: only the region a dialog was opened from waits for it', async () => {
        await expectDialogOutlivesRegionRefresh(page, member)
      })

      await test.step('APP-PAGES-REGIONS-018: saving a dialog a refresh waited for draws both changes', async () => {
        await expectSavingDialogDrawsWhatWaited(page, member)
      })

      // Last: it changes the browser's session
      await test.step('APP-PAGES-REGIONS-005: another reader’s answer loads the document', async () => {
        await expectOtherReaderAnswerLoadsDocument(page, signOut, signIn)
      })

      await member.dispose()
    }
  )
})
