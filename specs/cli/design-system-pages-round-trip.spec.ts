/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { pageImportRefusalCodeSchema } from '@/domain/models/api/admin/design-system/page-import-report'
import {
  pageNodeMapSchema,
  type PageNodeMap,
} from '@/domain/models/api/admin/design-system/page-node-map'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { readConfigText } from '@/specs/helpers/app-layout'
import {
  DASHBOARD,
  HARBOUR_DESK,
  SETTINGS,
  dashboardNode,
  digestsOf,
  editStampedBoard,
  exportBundle,
  expectPageReport,
  expectPagesExport,
  importPages,
  nodeByKey,
  readJson,
  reportPage,
  scratch,
  sha256Of,
  writeConfig,
} from './_design-system-pages'
import {
  HARBOUR_NOW,
  canvasDirOf,
  defaultBoardOf,
  readCanvas,
  writeSeedFolder,
} from './_design-system-pages-console'

/**
 * E2E Tests for the page round trip through a Claude Design canvas
 *
 * Source: docs/user-stories/as-developer/cli/design-system-pages-round-trip.md
 *
 * The canvas carries what a page DOES, not only how it looks: each kit node
 * that has a binding, a visibility rule, a data source or a form reference
 * carries it as a `data-sovrium-*` attribute holding the config's own JSON,
 * and the page import reads an edited attribute back as that config edit. The
 * export also writes a round-trip guide into the canvas, generated from the
 * import's own carried, kept and refused tables, and the import gives one
 * verdict per board so an agent can check its edit before handing it back.
 *
 * CLI only, no server, no network.
 *
 * Decision: DEC-817.
 */

/** The ticket page of {@link ROUND_TRIP_DESK}. */
const TICKET = 'ticket'

/** The path id of a ticket page node. */
const ticketNode = (...segments: readonly (string | number)[]): string =>
  `${TICKET}:/components/${segments.join('/')}`

/**
 * The support desk with a page bound to one ticket and two forms:
 *
 * - `ticket-title` (node 0) is bound text, `$record.title`, drawn as a sample
 * - `priority-banner` (node 1) shows only on a ticket holding a priority
 * - `reply-form` (node 2) embeds the `reply` form; `escalate` is a second form
 * - `back` (node 3) is a button that leads nowhere yet
 *
 * `customers` is a second declared table a grid may be re-pointed at.
 */
const ROUND_TRIP_DESK = {
  ...HARBOUR_DESK,
  tables: [
    ...HARBOUR_DESK.tables,
    {
      id: 2,
      name: 'customers',
      // The ticket grid's columns are on this table too, so the grid re-pointed
      // here still validates: the import judges the whole config before writing.
      fields: [
        { id: 1, name: 'name', type: 'single-line-text', required: true },
        { id: 2, name: 'title', type: 'single-line-text' },
        { id: 3, name: 'status', type: 'single-line-text' },
      ],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'reply',
      title: 'Reply to the customer',
      submitTo: { table: 'tickets' },
      fields: [{ kind: 'table-field', column: 'title', required: true, label: 'Reply' }],
    },
    {
      id: 2,
      name: 'escalate',
      title: 'Escalate the ticket',
      submitTo: { table: 'tickets' },
      fields: [{ kind: 'table-field', column: 'priority', label: 'Priority' }],
    },
  ],
  pages: [
    ...HARBOUR_DESK.pages,
    {
      name: TICKET,
      path: '/tickets/:id',
      dataSource: { table: 'tickets', mode: 'single', param: 'id' },
      components: [
        { type: 'text', key: 'ticket-title', element: 'h1', content: '$record.title' },
        {
          type: 'container',
          key: 'priority-banner',
          visibility: { record: { field: 'priority', isNotEmpty: true } },
          children: [{ type: 'text', element: 'p', content: 'This ticket has a priority.' }],
        },
        { type: 'form', key: 'reply-form', formRef: 'reply' },
        { type: 'button', key: 'back', variant: 'outline', children: ['Back to the desk'] },
      ],
    },
  ],
}

/** The JSON the page entries of {@link ROUND_TRIP_DESK} hold, as a config file reads back. */
interface DeskConfig {
  readonly pages: readonly { readonly name: string; readonly components: readonly unknown[] }[]
}

/** Export the round-trip desk with its pages into a fresh scratch directory. */
async function exportRoundTripDesk(): Promise<{
  readonly dir: string
  readonly configPath: string
  readonly bundleDir: string
  readonly cleanup: () => Promise<void>
}> {
  const { dir, cleanup } = await scratch()
  const configPath = await writeConfig(dir, ROUND_TRIP_DESK)
  const bundleDir = await expectPagesExport(configPath, dir)
  return { dir, configPath, bundleDir, cleanup }
}

/** The bytes of a file, hashed, to prove a write wrote nothing. */
const digestOf = async (path: string): Promise<string> => sha256Of(await readFile(path))

/** One page's components, read back from the config on disk. */
const componentsOf = async (configPath: string, page: string): Promise<readonly unknown[]> => {
  const config = (await readJson(configPath)) as DeskConfig
  const entry = config.pages.find((candidate) => candidate.name === page)
  expect(entry, `the config declares no page ${page}`).toBeDefined()
  return entry?.components ?? []
}

/** The value of one attribute of one stamped element of a board, or null. */
const stampedAttribute = (page: Page, html: string, id: string, name: string) =>
  page.evaluate(
    ({ source, target, attribute }) => {
      const doc = new DOMParser().parseFromString(source, 'text/html')
      const element = doc.querySelector(`[data-sovrium-id="${target}"]`)
      if (element === null) throw new Error(`no element is stamped ${target}`)
      return { value: element.getAttribute(attribute), text: element.textContent ?? '' }
    },
    { source: html, target: id, attribute: name }
  )

/** Edit the default board of a page and write it back where it was. */
async function editBoardOf(
  page: Page,
  bundleDir: string,
  name: string,
  edits: Parameters<typeof editStampedBoard>[2]
): Promise<void> {
  const board = await defaultBoardOf(bundleDir, name)
  await writeFile(
    join(canvasDirOf(bundleDir), board.file),
    await editStampedBoard(page, board.html, edits),
    'utf-8'
  )
}

/** The page of {@link LINED_HOME}. */
const HOME = 'home'

/** The path id of a node on {@link HOME}. */
const homeNode = (...segments: readonly (string | number)[]): string =>
  `${HOME}:/components/${segments.join('/')}`

/**
 * A home page whose stack is spaced on the default scale (gap-6, 1.5rem), in
 * an app declaring two spacing steps of its own: `line` (1.75rem) and
 * `line-two` (3.5rem), which a layout edit landing on them is written as.
 */
const LINED_HOME = {
  name: 'lined-home',
  design: { spacing: { line: '1.75rem', 'line-two': '3.5rem' } },
  pages: [
    {
      name: HOME,
      path: '/',
      components: [
        {
          type: 'container',
          props: { className: 'flex flex-col gap-6' },
          children: [
            { type: 'text', element: 'p', content: 'Moorings booked this week' },
            { type: 'text', element: 'p', content: 'Berths free tonight' },
          ],
        },
      ],
    },
  ],
}

/** The pages of {@link SEEDED_DESK}. */
const QUEUE_PAGE = 'queue'
const TICKETS_PAGE = 'tickets'

/** The path id of a top-level node of a page of {@link SEEDED_DESK}. */
const deskNode = (page: string, index: number): string => `${page}:/components/${index}`

/** The tickets the seed folder of {@link SEEDED_DESK} holds, in file order. */
const SEEDED_TICKETS = ['Fender torn on the north quay', 'Harbour light out'] as const

/**
 * A desk whose two pages draw what a seed folder holds:
 *
 * - `queue` places the `desk-shell` template, which greets the signed-in
 *   account and lists the tickets she owns (a grid filtered on
 *   `$currentUser.id`), beside the page's own heading;
 * - `tickets` draws every ticket in a grid, a data island.
 */
const SEEDED_DESK = {
  name: 'seeded-desk',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'tickets',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        { id: 2, name: 'status', type: 'single-line-text' },
        { id: 3, name: 'owner', type: 'user' },
      ],
    },
  ],
  components: [
    {
      name: 'desk-shell',
      type: 'container',
      children: [
        { type: 'text', element: 'p', content: 'Signed in as $currentUser.name' },
        {
          type: 'table',
          dataSource: {
            table: 'tickets',
            filter: [{ field: 'owner', operator: 'eq', value: '$currentUser.id' }],
          },
          columns: [{ field: 'title' }],
        },
      ],
    },
  ],
  pages: [
    {
      name: QUEUE_PAGE,
      path: '/queue',
      components: [
        { component: 'desk-shell', key: 'shell' },
        { type: 'text', key: 'heading', element: 'h1', content: 'Open tickets' },
      ],
    },
    {
      name: TICKETS_PAGE,
      path: '/tickets',
      components: [
        { type: 'text', element: 'h1', content: 'Every ticket' },
        {
          type: 'table',
          key: 'ticket-grid',
          dataSource: { table: 'tickets' },
          columns: [{ field: 'title' }, { field: 'status' }],
        },
      ],
    },
  ],
}

/** The seed folder of {@link SEEDED_DESK}: one admin, Ines Moreau, and two tickets, one hers. */
const SEEDED_DESK_SEED: Readonly<Record<string, string>> = {
  'users.yaml': `users:
  - email: ines@harbour.example
    name: Ines Moreau
    role: admin
    password: ines-seed-password-2026
`,
  'tickets.yaml': `records:
  - key: fender
    fields:
      title: ${SEEDED_TICKETS[0]}
      status: Open
      owner: '@user:ines@harbour.example'
  - key: light
    fields:
      title: ${SEEDED_TICKETS[1]}
      status: Closed
`,
}

/** Export {@link SEEDED_DESK} with its seed folder, at a fixed instant, asserting it succeeded. */
async function exportSeededDesk(
  dir: string
): Promise<{ readonly configPath: string; readonly bundleDir: string }> {
  const configPath = await writeConfig(dir, SEEDED_DESK)
  const seed = await writeSeedFolder(dir, SEEDED_DESK_SEED)
  const { bundleDir, result } = await exportBundle(configPath, dir, {
    pages: true,
    extra: ['--seed', seed, '--now', HARBOUR_NOW],
  })
  expect(result.exitCode, `the seeded export failed:\n${result.stdout}${result.stderr}`).toBe(0)
  return { configPath, bundleDir }
}

/** The new page {@link addNewBoard} draws by default, and its board file. */
const USAGE = 'usage'
const USAGE_BOARD = 'usage/Usage.dc.html'

/** The path id of a node on a new page. */
const newNode = (page: string, ...segments: readonly (string | number)[]): string =>
  `${page}:/components/${segments.join('/')}`

/** An attribute value as a board writes it: double quotes escaped. */
const attributeOf = (value: unknown): string =>
  (typeof value === 'string' ? value : JSON.stringify(value)).replaceAll('"', '&quot;')

/**
 * A new board written into a canvas the way an agent adds one: a copy of the
 * settings board whose root names `page` and carries `rootAttributes`, and
 * whose main holds `mainHtml` (kit nodes, unstamped since they are new). The
 * board is listed in `canvas.json` as Claude Design lists a board.
 */
async function addNewBoard(
  bundleDir: string,
  options: {
    readonly file?: string
    readonly page?: string
    readonly rootAttributes?: Readonly<Record<string, string>>
    readonly mainHtml: string
  }
): Promise<string> {
  const file = options.file ?? USAGE_BOARD
  const name = options.page ?? USAGE
  const settings = (await defaultBoardOf(bundleDir, SETTINGS)).html
  const attributes = Object.entries(options.rootAttributes ?? {})
    .map(([attribute, value]) => ` ${attribute}="${attributeOf(value)}"`)
    .join('')
  const board = settings
    .replace(`data-sovrium-page="${SETTINGS}"`, `data-sovrium-page="${name}"${attributes}`)
    .replace(/<main\b[^>]*>[\s\S]*<\/main>/, `<main>${options.mainHtml}</main>`)
  expect(board, 'the settings board carries no root to copy').toContain(
    `data-sovrium-page="${name}"`
  )
  await mkdir(join(canvasDirOf(bundleDir), file, '..'), { recursive: true })
  await writeFile(join(canvasDirOf(bundleDir), file), board, 'utf-8')
  const indexPath = join(canvasDirOf(bundleDir), 'canvas.json')
  const index = (await readJson(indexPath)) as {
    readonly boards: Readonly<Record<string, unknown>>
    readonly order: readonly string[]
  }
  await writeFile(
    indexPath,
    JSON.stringify({
      ...index,
      boards: { ...index.boards, [file]: { page: 'public', title: name } },
      order: index.order.includes(file) ? index.order : [...index.order, file],
    }),
    'utf-8'
  )
  return file
}

/** The page entries of a config file on disk, YAML or JSON. */
const pagesOnDisk = async (
  configPath: string
): Promise<readonly Readonly<Record<string, unknown>>[]> => {
  const text = await readConfigText(configPath)
  const parsed = (configPath.endsWith('.json') ? JSON.parse(text) : Bun.YAML.parse(text)) as {
    readonly pages: readonly Readonly<Record<string, unknown>>[]
  }
  return parsed.pages
}

/** The 1-based line of the first line of a source holding a text. */
const lineOf = (source: string, text: string): number =>
  source.split('\n').findIndex((line) => line.includes(text)) + 1

/**
 * A shop's item page (`-023`) whose container repeats once per entry of the
 * item's `facts` list, each copy a description list; the seed's first item
 * holds two facts, so its board draws the list twice.
 */
const FACTS_SHOP = {
  name: 'quayside-facts',
  tables: [
    {
      id: 1,
      name: 'items',
      permissions: { read: 'all' },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'facts', type: 'json' },
      ],
    },
  ],
  pages: [
    {
      name: 'detail',
      path: '/items/:id',
      access: 'all',
      dataSource: { table: 'items', mode: 'single', param: 'id' },
      components: [
        {
          type: 'container',
          repeat: { record: 'facts', as: 'q' },
          children: [{ type: 'description-list', items: [{ term: 'Confirms', detail: '$q.yes' }] }],
        },
      ],
    },
  ],
}

/** The seed folder of {@link FACTS_SHOP}: a first item with two facts, a second with one. */
const FACTS_SEED: Readonly<Record<string, string>> = {
  'items.yaml': `mergeOn: [title]
records:
  - { key: a, fields: { title: First, facts: [{ yes: One, no: Two }, { yes: Three, no: Four }] } }
  - { key: b, fields: { title: Second, facts: [{ yes: Five, no: Six }] } }
`,
}

/** The order page of {@link ORDERS_DESK}, and the path id of one of its nodes. */
const ORDER = 'order'
const orderNode = (...segments: readonly (string | number)[]): string =>
  `${ORDER}:/components/${segments.join('/')}`

/**
 * An order desk (`-025`, `-026`): an order page whose container holds the
 * order's title and a description list, and an orders page a new link on
 * the order board can lead to.
 */
const ORDERS_DESK = {
  name: 'quayside-orders',
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'customer', type: 'single-line-text' },
      ],
    },
  ],
  pages: [
    {
      name: 'orders',
      path: '/orders',
      components: [{ type: 'text', element: 'h1', content: 'Orders' }],
    },
    {
      name: ORDER,
      path: '/orders/:id',
      dataSource: { table: 'orders' },
      components: [
        {
          type: 'container',
          children: [
            { type: 'text', element: 'h1', content: '$record.title' },
            { type: 'description-list', items: [{ term: 'Customer', field: 'customer' }] },
          ],
        },
      ],
    },
  ],
}

/** The seed folder of {@link ORDERS_DESK}: one order. */
const ORDERS_SEED: Readonly<Record<string, string>> = {
  'orders.yaml': `table: orders
records:
  - key: first
    fields: { title: First order, customer: Ada Lovelace }
`,
}

/** The two kit nodes a designer draws on the order board, in front of its description list. */
const DRAWN_NOTE = 'Delivered within two days.'
const DRAWN_LINK = 'All orders'
const DRAWN_NODES =
  `<p class="text-sm text-muted-foreground" data-kit="text" data-kit-content>${DRAWN_NOTE}</p>` +
  `<a href="#" class="text-sm font-medium underline" data-kit="link" data-sovrium-href="/orders" data-kit-content>${DRAWN_LINK}</a>`

/** Export a config with its pages and a seed folder, asserting it succeeded. */
async function exportWithSeed(
  dir: string,
  config: unknown,
  seedFiles: Readonly<Record<string, string>>
): Promise<{ readonly configPath: string; readonly bundleDir: string }> {
  const configPath = await writeConfig(dir, config)
  const seed = await writeSeedFolder(dir, seedFiles)
  const { bundleDir, result } = await exportBundle(configPath, dir, {
    pages: true,
    extra: ['--seed', seed, '--now', HARBOUR_NOW],
  })
  expect(result.exitCode, `the seeded export failed:\n${result.stdout}${result.stderr}`).toBe(0)
  return { configPath, bundleDir }
}

/** Insert markup on the order board just before its description list, as an agent edits the source. */
async function drawBeforeDescriptionList(page: Page, bundleDir: string): Promise<void> {
  const board = await defaultBoardOf(bundleDir, ORDER)
  const edited = await page.evaluate(
    ({ source, target, markup }) => {
      const doc = new DOMParser().parseFromString(source, 'text/html')
      const list = doc.querySelector(`[data-sovrium-id="${target}"]`)
      if (list === null) throw new Error(`no element is stamped ${target}`)
      list.insertAdjacentHTML('beforebegin', markup)
      return `<!doctype html>\n${doc.documentElement.outerHTML}`
    },
    { source: board.html, target: orderNode(0, 'children', 1), markup: DRAWN_NODES }
  )
  await writeFile(join(canvasDirOf(bundleDir), board.file), edited, 'utf-8')
}

/** Assert a report page holds no change of any kind. */
const expectNoChange = (report: Parameters<typeof reportPage>[0], name: string): void => {
  const entry = reportPage(report, name)
  expect(entry.moved).toEqual([])
  expect(entry.added).toEqual([])
  expect(entry.removed).toEqual([])
  expect(entry.changes).toEqual([])
  expect(entry.refused).toEqual([])
}

/** The page of {@link VERSIONED_HOME}, and the path id of one of its nodes. */
const VERSIONED = 'about'
const versionedNode = (index: number): string => `${VERSIONED}:/components/0/children/${index}`

/** An about page (`-024`) printing the engine it runs on beside a literal heading. */
const VERSIONED_HOME = {
  name: 'quayside-about',
  pages: [
    {
      name: VERSIONED,
      path: '/',
      components: [
        {
          type: 'container',
          children: [
            { type: 'text', element: 'h1', content: 'About the quay' },
            { type: 'text', content: 'Built with Sovrium v$app.engineVersion' },
          ],
        },
      ],
    },
  ],
}

/** An engine version no release of this export can carry: the one an earlier engine drew. */
const EARLIER_ENGINE = '0.1.0'

/**
 * Make a canvas read as an earlier engine drew it: every file of the canvas
 * that names the running engine's version names {@link EARLIER_ENGINE}
 * instead, the drawn text and any record of the version alike.
 */
async function drawnByEarlierEngine(canvas: string, version: string): Promise<void> {
  const glob = new Bun.Glob('**/*.{html,json}')
  for await (const file of glob.scan({ cwd: canvas })) {
    const path = join(canvas, file)
    const text = await readFile(path, 'utf-8')
    if (text.includes(version)) await writeFile(path, text.replaceAll(version, EARLIER_ENGINE))
  }
}

test.describe('US-CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP: round trip through a Claude Design canvas', () => {
  test(
    'CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-001: a canvas board carries each node’s binding, visibility rule, data source and form reference as data-sovrium attributes in the config’s own JSON, a bound node still draws its sample, and the export imported back unedited changes nothing',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: The support desk with a ticket page, exported with its pages
      const { configPath, bundleDir, cleanup } = await exportRoundTripDesk()
      try {
        const dashboard = (await defaultBoardOf(bundleDir, DASHBOARD)).html
        const ticket = (await defaultBoardOf(bundleDir, TICKET)).html
        const attribute = (html: string, id: string, name: string) =>
          stampedAttribute(page, html, id, name)

        // THEN: Bound text carries its expression exactly as the config writes it
        expect((await attribute(dashboard, dashboardNode(4), 'data-sovrium-bind')).value).toBe(
          'Welcome back, $currentUser.name'
        )
        const title = await attribute(ticket, ticketNode(0), 'data-sovrium-bind')
        expect(title.value).toBe('$record.title')

        // AND: Its drawn text is still the sample, never the expression
        expect(title.text).not.toContain('$record')
        expect(title.text.trim().length).toBeGreaterThan(0)

        // AND: Rules and sources are the config's own JSON
        const json = async (html: string, id: string, name: string): Promise<unknown> =>
          JSON.parse((await attribute(html, id, name)).value ?? 'null')
        expect(await json(dashboard, dashboardNode(2), 'data-sovrium-visible')).toEqual({
          roles: ['admin'],
        })
        expect(await json(ticket, ticketNode(1), 'data-sovrium-visible')).toEqual({
          record: { field: 'priority', isNotEmpty: true },
        })
        expect(await json(dashboard, dashboardNode(5), 'data-sovrium-source')).toEqual({
          table: 'tickets',
        })
        expect(await json(dashboard, dashboardNode(6), 'data-sovrium-source')).toEqual({
          system: { endpoint: '/api/admin/users' },
        })
        expect((await attribute(ticket, ticketNode(2), 'data-sovrium-form')).value).toBe('reply')

        // AND: A literal node carries none of them
        for (const name of [
          'data-sovrium-bind',
          'data-sovrium-visible',
          'data-sovrium-source',
          'data-sovrium-form',
        ]) {
          expect((await attribute(dashboard, dashboardNode(3), name)).value, name).toBeNull()
        }

        // WHEN: The canvas is written back unedited
        const before = await digestOf(configPath)
        const report = await expectPageReport(canvasDirOf(bundleDir), configPath, ['--write'])

        // THEN: No page changes, and zero bytes are written
        for (const entry of report.pages) {
          expect(entry.changes, entry.name).toEqual([])
          expect(entry.refused, entry.name).toEqual([])
        }
        expect(report.written?.bytes).toBe(0)
        expect(await digestOf(configPath)).toBe(before)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-002: an edited data-sovrium-visible is written as that node’s visibility and reported',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: The desk, exported; on the ticket board the agent shows the
      // priority banner only on escalated tickets
      const { configPath, bundleDir, cleanup } = await exportRoundTripDesk()
      try {
        const escalated = { record: { field: 'status', eq: 'Escalated' } }
        await editBoardOf(page, bundleDir, TICKET, [
          { id: ticketNode(1), attributes: { 'data-sovrium-visible': JSON.stringify(escalated) } },
        ])

        // WHEN: The canvas is written back
        const report = await expectPageReport(canvasDirOf(bundleDir), configPath, ['--write'])

        // THEN: The change is reported on the banner
        expect(reportPage(report, TICKET).changes).toEqual([
          expect.objectContaining({ node: ticketNode(1), property: 'visibility' }),
        ])

        // AND: The banner's visibility is the new rule, its child kept
        const banner = nodeByKey(await componentsOf(configPath, TICKET), 'priority-banner')
        expect(banner?.['visibility']).toEqual(escalated)
        expect(banner?.['children']).toEqual([
          { type: 'text', element: 'p', content: 'This ticket has a priority.' },
        ])
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-003: an edited data-sovrium-source is written as that node’s data source, and one naming a table the config does not declare is refused by name and nothing is written',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: The desk, exported; the agent re-points the ticket grid at customers
      const { configPath, bundleDir, cleanup } = await exportRoundTripDesk()
      try {
        await editBoardOf(page, bundleDir, DASHBOARD, [
          {
            id: dashboardNode(5),
            attributes: { 'data-sovrium-source': JSON.stringify({ table: 'customers' }) },
          },
        ])

        // WHEN: The canvas is written back
        const report = await expectPageReport(canvasDirOf(bundleDir), configPath, ['--write'])

        // THEN: The grid now reads customers
        expect(reportPage(report, DASHBOARD).changes).toEqual([
          expect.objectContaining({ node: dashboardNode(5), property: 'dataSource' }),
        ])
        const grid = nodeByKey(await componentsOf(configPath, DASHBOARD), 'ticket-grid')
        expect(grid?.['dataSource']).toEqual({ table: 'customers' })

        // WHEN: It is pointed at deployments, a table the config does not declare
        const before = await digestOf(configPath)
        await editBoardOf(page, bundleDir, DASHBOARD, [
          {
            id: dashboardNode(5),
            attributes: { 'data-sovrium-source': JSON.stringify({ table: 'deployments' }) },
          },
        ])
        const refused = await expectPageReport(canvasDirOf(bundleDir), configPath, ['--write'])

        // THEN: It is refused naming the table, and nothing is written
        expect(reportPage(refused, DASHBOARD).refused).toEqual([
          {
            node: dashboardNode(5),
            code: 'UNDECLARED_REFERENCE',
            reason: expect.stringContaining('deployments'),
          },
        ])
        expect(await digestOf(configPath)).toBe(before)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-004: a data-sovrium-href added to a button is written as its navigation to that page, and one to a page the config does not declare is refused by name',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: The desk, exported; the agent links the ticket page's back button to the dashboard
      const { configPath, bundleDir, cleanup } = await exportRoundTripDesk()
      try {
        await editBoardOf(page, bundleDir, TICKET, [
          { id: ticketNode(3), attributes: { 'data-sovrium-href': '/dashboard' } },
        ])

        // WHEN: The canvas is written back
        await expectPageReport(canvasDirOf(bundleDir), configPath, ['--write'])

        // THEN: The button navigates to the dashboard, its label and variant kept
        expect(nodeByKey(await componentsOf(configPath, TICKET), 'back')).toEqual({
          type: 'button',
          key: 'back',
          variant: 'outline',
          action: { type: 'navigate', path: '/dashboard' },
          children: ['Back to the desk'],
        })

        // WHEN: It is pointed at /reports, which no page of the config draws
        const before = await digestOf(configPath)
        await editBoardOf(page, bundleDir, TICKET, [
          { id: ticketNode(3), attributes: { 'data-sovrium-href': '/reports' } },
        ])
        const report = await expectPageReport(canvasDirOf(bundleDir), configPath, ['--write'])

        // THEN: It is refused naming the address, and nothing is written
        expect(reportPage(report, TICKET).refused).toEqual([
          {
            node: ticketNode(3),
            code: 'UNDECLARED_REFERENCE',
            reason: expect.stringContaining('/reports'),
          },
        ])
        expect(await digestOf(configPath)).toBe(before)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-005: an edited data-sovrium-bind is written as that node’s binding, and the sample text it draws is never read as copy',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: The desk, exported; the agent rebinds the welcome line and,
      // as a designer would, retypes the sample it draws
      const { configPath, bundleDir, cleanup } = await exportRoundTripDesk()
      try {
        await editBoardOf(page, bundleDir, DASHBOARD, [
          {
            id: dashboardNode(4),
            attributes: { 'data-sovrium-bind': 'Good to see you, $currentUser.name' },
            innerHtml: 'Good to see you, Ada',
          },
        ])

        // WHEN: The canvas is written back
        const report = await expectPageReport(canvasDirOf(bundleDir), configPath, ['--write'])

        // THEN: The binding is reported and written, and the drawn text is no
        // edit of the bound text
        const dashboard = reportPage(report, DASHBOARD)
        expect(dashboard.changes).toEqual([
          {
            node: dashboardNode(4),
            property: 'content',
            before: 'Welcome back, $currentUser.name',
            after: 'Good to see you, $currentUser.name',
          },
        ])
        expect(dashboard.refused).toEqual([])
        const welcome = nodeByKey(await componentsOf(configPath, DASHBOARD), 'welcome')
        expect(welcome?.['content']).toBe('Good to see you, $currentUser.name')
        expect(JSON.stringify(await readJson(configPath))).not.toContain('Ada')
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-006: an edited data-sovrium-form is written as that node’s form reference, and a form the config does not declare is refused by name',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: The desk, exported; the agent swaps the ticket's reply form for the escalation form
      const { configPath, bundleDir, cleanup } = await exportRoundTripDesk()
      try {
        await editBoardOf(page, bundleDir, TICKET, [
          { id: ticketNode(2), attributes: { 'data-sovrium-form': 'escalate' } },
        ])

        // WHEN: The canvas is written back
        await expectPageReport(canvasDirOf(bundleDir), configPath, ['--write'])

        // THEN: The embedded form is the escalation form
        expect(nodeByKey(await componentsOf(configPath, TICKET), 'reply-form')?.['formRef']).toBe(
          'escalate'
        )

        // WHEN: It names `refund`, which the config does not declare
        const before = await digestOf(configPath)
        await editBoardOf(page, bundleDir, TICKET, [
          { id: ticketNode(2), attributes: { 'data-sovrium-form': 'refund' } },
        ])
        const report = await expectPageReport(canvasDirOf(bundleDir), configPath, ['--write'])

        // THEN: It is refused naming the form, and nothing is written
        expect(reportPage(report, TICKET).refused).toEqual([
          {
            node: ticketNode(2),
            code: 'UNDECLARED_REFERENCE',
            reason: expect.stringContaining('refund'),
          },
        ])
        expect(await digestOf(configPath)).toBe(before)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-007: the export writes a round-trip guide beside the canvas and a canvas note pointing to it, listing every row of the import’s carried, kept and refused tables and every refusal code, and two exports are byte-identical',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The desk, exported
      const { dir, configPath, bundleDir, cleanup } = await exportRoundTripDesk()
      try {
        // WHEN: It is exported a second time, into another folder
        const second = await expectPagesExport(configPath, dir, 'second')

        // THEN: The guide sits in the Claude Design project
        const guidePath = join(bundleDir, 'adapters', 'claude-design', 'project', 'SOVRIUM.md')
        const guide = await readFile(guidePath, 'utf-8')

        // AND: A note on the canvas points to it
        const notes = Object.values((await readCanvas(bundleDir)).notes)
        expect(notes.some((note) => note.text.includes('SOVRIUM.md'))).toBe(true)

        // AND: The import's three tables are published with the node map, and
        // every row of each is in the guide, under its table
        const map: PageNodeMap = decodeOrThrow(pageNodeMapSchema)(
          await readJson(join(bundleDir, 'pages', 'node-map.json'))
        )
        const tables = map.roundTrip
        expect(tables, 'the node map publishes no round-trip tables').toBeDefined()
        for (const [table, rows] of Object.entries(tables ?? {})) {
          expect(rows.length, table).toBeGreaterThan(0)
          for (const row of rows) {
            expect(guide, `${table}: ${row.edit}`).toContain(row.edit)
            expect(guide, `${table}: ${row.outcome}`).toContain(row.outcome)
          }
        }

        // AND: The rows cover the round trip's own edits: a class read for
        // layout, a rule carried as an attribute, a new page, every refusal
        const carried = JSON.stringify(tables?.carried)
        expect(carried).toContain('class')
        expect(carried).toContain('data-sovrium-visible')
        expect(guide).toContain('--new-pages')
        expect(guide).toContain('data-sovrium-path')
        for (const code of pageImportRefusalCodeSchema.literals) {
          expect(JSON.stringify(tables?.refused), code).toContain(code)
        }

        // AND: The two exports are byte for byte the same
        const canvasOf = (bundle: string) => join(bundle, 'adapters', 'claude-design')
        expect([...(await digestsOf(canvasOf(second)))]).toEqual([
          ...(await digestsOf(canvasOf(bundleDir))),
        ])
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-008: a dry run with --json gives one verdict per board, naming the nodes it carries, keeps and refuses, and an unedited board as unchanged',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: The desk, exported; on the dashboard board the agent rewrites
      // the intro, rewrites the bound welcome line and pads the KPI row by 13px
      const { configPath, bundleDir, cleanup } = await exportRoundTripDesk()
      try {
        const before = await digestOf(configPath)
        await editBoardOf(page, bundleDir, DASHBOARD, [
          { id: dashboardNode(3), innerHtml: 'All open tickets, oldest first.' },
          { id: dashboardNode(4), innerHtml: 'Hello there' },
          { id: dashboardNode(1), attributes: { style: 'padding: 13px' } },
        ])

        // WHEN: The canvas is read as a dry run with --json
        const report = await expectPageReport(canvasDirOf(bundleDir), configPath, ['--dry-run'])

        // THEN: The dashboard board names each node by what becomes of it
        const dashboardFile = (await defaultBoardOf(bundleDir, DASHBOARD)).file
        const verdicts = report.boards ?? []
        expect(verdicts.find((verdict) => verdict.drawing === dashboardFile)).toEqual({
          drawing: dashboardFile,
          page: DASHBOARD,
          unchanged: false,
          carried: [dashboardNode(3)],
          kept: [dashboardNode(1)],
          refused: [dashboardNode(4)],
        })

        // AND: The untouched boards are unchanged, with nothing in any list
        const settingsFile = (await defaultBoardOf(bundleDir, SETTINGS)).file
        expect(verdicts.find((verdict) => verdict.drawing === settingsFile)).toEqual({
          drawing: settingsFile,
          page: SETTINGS,
          unchanged: true,
          carried: [],
          kept: [],
          refused: [],
        })
        expect(verdicts.map((verdict) => verdict.page).sort()).toEqual(
          [DASHBOARD, SETTINGS, TICKET].sort()
        )

        // AND: A dry run writes nothing
        expect(report.written).toBeUndefined()
        expect(await digestOf(configPath)).toBe(before)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-009: a data-sovrium-source whose sort or filter names a field the table does not declare is refused by name in a dry run exactly as with --write, and nothing is written, while a sort on a declared field is reported as a change',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: The desk, exported; the agent sorts the ticket grid by priority,
      // a field the tickets table declares (the control)
      const { configPath, bundleDir, cleanup } = await exportRoundTripDesk()
      try {
        const before = await digestOf(configPath)
        const pointGridAt = (source: unknown) =>
          editBoardOf(page, bundleDir, DASHBOARD, [
            { id: dashboardNode(5), attributes: { 'data-sovrium-source': JSON.stringify(source) } },
          ])
        await pointGridAt({ table: 'tickets', sort: [{ field: 'priority', direction: 'desc' }] })

        // WHEN: The canvas is read as a dry run
        const declared = await expectPageReport(canvasDirOf(bundleDir), configPath, ['--dry-run'])

        // THEN: The sort is reported as the grid's new data source, and nothing is written
        expect(reportPage(declared, DASHBOARD).changes).toEqual([
          expect.objectContaining({ node: dashboardNode(5), property: 'dataSource' }),
        ])
        expect(await digestOf(configPath)).toBe(before)

        for (const [source, field] of [
          [{ table: 'tickets', sort: [{ field: 'deadline', direction: 'asc' }] }, 'deadline'],
          [
            { table: 'tickets', filter: [{ field: 'assignee', operator: 'eq', value: 'Nadia' }] },
            'assignee',
          ],
        ] as const) {
          // WHEN: The grid is sorted, or filtered, by a field tickets does not declare,
          // and the canvas is read as a dry run, then written
          await pointGridAt(source)
          for (const mode of ['--dry-run', '--write']) {
            const report = await expectPageReport(canvasDirOf(bundleDir), configPath, [mode])

            // THEN: Each mode refuses the edit on the dashboard's grid, naming the field
            const dashboard = reportPage(report, DASHBOARD)
            expect(dashboard.refused, mode).toEqual([
              {
                node: dashboardNode(5),
                code: 'UNDECLARED_REFERENCE',
                reason: expect.stringContaining(field),
              },
            ])
            expect(dashboard.changes, mode).toEqual([])
          }

          // AND: ...and nothing is written
          expect(await digestOf(configPath)).toBe(before)
        }
      } finally {
        await cleanup()
      }
    }
  )

  // ============================================================================
  // New pages (DEC-850): a board drawing a page the config does not declare,
  // brought back with --new-pages, judged as an edited page is
  // ============================================================================

  test(
    'CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-010: with --new-pages, a dry run reports a board of an undeclared page as a new page named from the page its root names, whatever its file, with its path, its added nodes and a layer that is no kit component refused on it, and writes nothing; --write then creates the page as reported, and it validates',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The desk, exported; the agent adds a board for a usage page,
      // filed as a draft, holding a heading, a loose span around a note, and a sentence
      const { configPath, bundleDir, cleanup } = await exportRoundTripDesk()
      try {
        const before = await digestOf(configPath)
        const draft = 'drafts/Seat-usage-v2.dc.html'
        await addNewBoard(bundleDir, {
          file: draft,
          mainHtml:
            '<h1 data-kit="text">Seat usage</h1>' +
            '<span>Draft, check with finance</span>' +
            '<p data-kit="text">Seats used this month: 14 of 20.</p>',
        })

        // WHEN: The canvas is read as a dry run with --new-pages
        const dry = await expectPageReport(canvasDirOf(bundleDir), configPath, [
          '--new-pages',
          '--dry-run',
        ])

        // THEN: The page is new, named usage as its root says, at /usage, its two kit texts added
        const usage = reportPage(dry, USAGE)
        expect(usage.created).toEqual({ path: '/usage' })
        expect(usage.added).toEqual([
          { node: newNode(USAGE, 0), type: 'text' },
          { node: newNode(USAGE, 1), type: 'text' },
        ])

        // AND: The span is refused on the page as a layer that is no kit component
        expect(usage.refused).toEqual([
          expect.objectContaining({
            code: 'NOT_A_KIT_COMPONENT',
            reason: expect.stringContaining('span'),
          }),
        ])

        // AND: Its board verdict carries the two texts and refuses the span
        const verdict = (dry.boards ?? []).find((board) => board.drawing === draft)
        expect(verdict?.page).toBe(USAGE)
        expect(verdict?.unchanged).toBe(false)
        expect(verdict?.carried).toEqual([newNode(USAGE, 0), newNode(USAGE, 1)])
        expect(verdict?.refused.length).toBe(1)

        // AND: A dry run writes nothing
        expect(dry.written).toBeUndefined()
        expect(await digestOf(configPath)).toBe(before)

        // WHEN: The canvas is written back with --new-pages
        await expectPageReport(canvasDirOf(bundleDir), configPath, ['--new-pages', '--write'])

        // THEN: The config gains the page as the dry run reported it, the span's text nowhere
        expect((await pagesOnDisk(configPath)).find((entry) => entry['name'] === USAGE)).toEqual({
          name: USAGE,
          path: '/usage',
          components: [
            { type: 'text', element: 'h1', content: 'Seat usage' },
            { type: 'text', element: 'p', content: 'Seats used this month: 14 of 20.' },
          ],
        })
        expect(await readConfigText(configPath)).not.toContain('check with finance')

        // AND: The declared pages are as they were, and the config validates
        expect((await pagesOnDisk(configPath)).map((entry) => entry['name'])).toEqual([
          DASHBOARD,
          SETTINGS,
          TICKET,
          USAGE,
        ])
        const validated = await captureCliCommand('validate', [configPath])
        expect(validated.exitCode, validated.stdout + validated.stderr).toBe(0)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-011: with --new-pages, a new board like a page the config does not declare, or two new boards on one address, is refused by name in a dry run exactly as with --write, and nothing is written',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The desk, exported; the agent adds a usage board said to be
      // like `billing`, a page the config does not declare
      const { configPath, bundleDir, cleanup } = await exportRoundTripDesk()
      try {
        const before = await digestOf(configPath)
        await addNewBoard(bundleDir, {
          rootAttributes: { 'data-sovrium-like': 'billing' },
          mainHtml: '<h1 data-kit="text">Seat usage</h1>',
        })

        for (const mode of ['--dry-run', '--write']) {
          // WHEN: The canvas is read with --new-pages, as a dry run and written
          const result = await importPages(canvasDirOf(bundleDir), configPath, [
            '--new-pages',
            mode,
          ])

          // THEN: It is refused, naming the board and the undeclared page
          expect(result.exitCode, mode).toBe(1)
          const output = result.stdout + result.stderr
          expect(output, mode).toContain(USAGE_BOARD)
          expect(output, mode).toContain('billing')
          expect(output, mode).toContain('Nothing was written')
        }

        // AND: Nothing is written
        expect(await digestOf(configPath)).toBe(before)

        // GIVEN: The usage board now likes nothing and sits at /usage, and a
        // seats board is drawn at /usage/, the same address
        await addNewBoard(bundleDir, {
          rootAttributes: { 'data-sovrium-path': '/usage' },
          mainHtml: '<h1 data-kit="text">Seat usage</h1>',
        })
        await addNewBoard(bundleDir, {
          file: 'seats/Seats.dc.html',
          page: 'seats',
          rootAttributes: { 'data-sovrium-path': '/usage/' },
          mainHtml: '<h1 data-kit="text">Seats</h1>',
        })

        for (const mode of ['--dry-run', '--write']) {
          // WHEN: The canvas is read with --new-pages
          const result = await importPages(canvasDirOf(bundleDir), configPath, [
            '--new-pages',
            mode,
          ])

          // THEN: The second board is refused, naming it, its path and the page holding it
          expect(result.exitCode, mode).toBe(1)
          const output = result.stdout + result.stderr
          expect(output, mode).toContain('seats/Seats.dc.html')
          expect(output, mode).toContain('/usage/')
          expect(output, mode).toContain(`the page ${USAGE}`)
        }

        // AND: Nothing is written, not even the usage page
        expect(await digestOf(configPath)).toBe(before)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-012: with --new-pages, a YAML config gains the new page after its last page entry, every other line kept byte for byte, its comments included, and it validates',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The desk as a block YAML config, a comment above its pages and
      // its forms after them, exported; the agent adds a usage board
      const { dir, cleanup } = await scratch()
      try {
        const configPath = join(dir, 'app.yaml')
        const yaml = Bun.YAML.stringify(ROUND_TRIP_DESK, null, 2).replace(
          /^pages:/m,
          '# The desk pages, in sidebar order\npages:'
        )
        const original = `# Harbour desk: the support team console\n${yaml}${yaml.endsWith('\n') ? '' : '\n'}`
        await writeFile(configPath, original, 'utf-8')
        const bundleDir = await expectPagesExport(configPath, dir)
        await addNewBoard(bundleDir, {
          rootAttributes: { 'data-sovrium-path': '/settings/usage' },
          mainHtml: '<h1 data-kit="text">Seat usage</h1>',
        })

        // WHEN: The canvas is written back with --new-pages
        await expectPageReport(canvasDirOf(bundleDir), configPath, ['--new-pages', '--write'])

        // THEN: Everything up to the end of the last page, and everything
        // after the pages block, is byte for byte what it was
        const text = await readFile(configPath, 'utf-8')
        const formsAt = original.indexOf('\nforms:')
        expect(formsAt, 'the YAML desk has no forms after its pages').toBeGreaterThan(0)
        expect(text.startsWith(original.slice(0, formsAt + 1))).toBe(true)
        expect(text.endsWith(original.slice(formsAt + 1))).toBe(true)

        // AND: What was inserted between them is the new page, and only it
        const inserted = Bun.YAML.parse(
          text.slice(formsAt + 1, text.length - (original.length - formsAt - 1))
        ) as readonly { readonly $ref: string }[]
        // The page is read from the file its one line names
        const pages = await Promise.all(
          inserted.map(async ({ $ref }) => Bun.YAML.parse(await readFile(join(dir, $ref), 'utf-8')))
        )
        expect(pages).toEqual([
          {
            name: USAGE,
            path: '/settings/usage',
            components: [{ type: 'text', element: 'h1', content: 'Seat usage' }],
          },
        ])

        // AND: The config validates
        const validated = await captureCliCommand('validate', [configPath])
        expect(validated.exitCode, validated.stdout + validated.stderr).toBe(0)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-013: with --new-pages, the binding, visibility rule, data source, form reference and link drawn on a new page’s nodes are written in the config’s own shape, the sample a bound text draws is never read as copy, and a node naming a table or form the config does not declare is refused by name and left out while the rest of the page is created',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The desk, exported; the agent adds a customers board whose
      // nodes carry the rules a page needs to do something
      const { configPath, bundleDir, cleanup } = await exportRoundTripDesk()
      try {
        const customersOnly = { table: 'customers', sort: [{ field: 'name', direction: 'asc' }] }
        const adminsOnly = { roles: ['admin'] }
        await addNewBoard(bundleDir, {
          file: 'customers/Customers.dc.html',
          page: 'customers',
          mainHtml:
            `<h1 data-kit="text" data-sovrium-bind="Customers of $currentUser.name">Customers of Ada Lovelace</h1>` +
            `<table data-kit="table" data-sovrium-source="${attributeOf(customersOnly)}"></table>` +
            `<p data-kit="text" data-sovrium-visible="${attributeOf(adminsOnly)}">Only admins see the export.</p>` +
            '<div data-kit="form" data-sovrium-form="escalate"></div>' +
            '<button data-kit="button" data-sovrium-href="/dashboard">Back to the desk</button>',
        })

        // WHEN: The canvas is written back with --new-pages
        const report = await expectPageReport(canvasDirOf(bundleDir), configPath, [
          '--new-pages',
          '--write',
        ])

        // THEN: Every rule is on its node, in the config's own shape
        expect(reportPage(report, 'customers').refused).toEqual([])
        const created = (await pagesOnDisk(configPath)).find(
          (entry) => entry['name'] === 'customers'
        )
        expect(created?.['components']).toEqual([
          { type: 'text', element: 'h1', content: 'Customers of $currentUser.name' },
          { type: 'table', dataSource: customersOnly },
          {
            type: 'text',
            element: 'p',
            content: 'Only admins see the export.',
            visibility: adminsOnly,
          },
          { type: 'form', formRef: 'escalate' },
          {
            type: 'button',
            action: { type: 'navigate', path: '/dashboard' },
            children: ['Back to the desk'],
          },
        ])

        // AND: The sample the bound heading draws is nowhere in the config
        expect(await readConfigText(configPath)).not.toContain('Ada Lovelace')
        const validated = await captureCliCommand('validate', [configPath])
        expect(validated.exitCode, validated.stdout + validated.stderr).toBe(0)

        // GIVEN: A fresh export; the agent draws the same board, its grid
        // pointed at deployments and its form at refund, neither declared
        const fresh = await exportRoundTripDesk()
        try {
          await addNewBoard(fresh.bundleDir, {
            file: 'customers/Customers.dc.html',
            page: 'customers',
            mainHtml:
              '<h1 data-kit="text">Customers</h1>' +
              `<table data-kit="table" data-sovrium-source="${attributeOf({ table: 'deployments' })}"></table>` +
              '<div data-kit="form" data-sovrium-form="refund"></div>' +
              '<p data-kit="text">Ask the desk for a new customer.</p>',
          })

          // WHEN: It is written back with --new-pages
          const refused = await expectPageReport(canvasDirOf(fresh.bundleDir), fresh.configPath, [
            '--new-pages',
            '--write',
          ])

          // THEN: Each undeclared reference is refused on its node, naming it
          expect(reportPage(refused, 'customers').refused).toEqual([
            {
              node: newNode('customers', 1),
              code: 'UNDECLARED_REFERENCE',
              reason: expect.stringContaining('deployments'),
            },
            {
              node: newNode('customers', 2),
              code: 'UNDECLARED_REFERENCE',
              reason: expect.stringContaining('refund'),
            },
          ])

          // AND: Those two nodes are left out, and the rest of the page is created
          expect(
            (await pagesOnDisk(fresh.configPath)).find((entry) => entry['name'] === 'customers')?.[
              'components'
            ]
          ).toEqual([
            { type: 'text', element: 'h1', content: 'Customers' },
            { type: 'text', element: 'p', content: 'Ask the desk for a new customer.' },
          ])
        } finally {
          await fresh.cleanup()
        }
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-014: with --new-pages, a new board whose data-sovrium-path is not a page path is refused naming the board and the path it draws, in a dry run exactly as with --write, and nothing is written',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The desk, exported; the agent adds a usage board marked for
      // `Seat Usage`, which is no address a page can answer
      const { configPath, bundleDir, cleanup } = await exportRoundTripDesk()
      try {
        const before = await digestOf(configPath)
        await addNewBoard(bundleDir, {
          rootAttributes: { 'data-sovrium-path': 'Seat Usage' },
          mainHtml: '<h1 data-kit="text">Seat usage</h1>',
        })

        for (const mode of ['--dry-run', '--write']) {
          // WHEN: The canvas is read with --new-pages, as a dry run and written
          const result = await importPages(canvasDirOf(bundleDir), configPath, [
            '--new-pages',
            mode,
          ])

          // THEN: It is refused naming the board and the path, before any write
          expect(result.exitCode, mode).toBe(1)
          const output = result.stdout + result.stderr
          expect(output, mode).toContain(USAGE_BOARD)
          expect(output, mode).toContain('Seat Usage')
          expect(output, mode).toContain('Nothing was written')
        }

        // AND: Nothing is written
        expect(await digestOf(configPath)).toBe(before)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-015: with --new-pages, a TypeScript config whose module writes its pages as an array literal gains the new page appended to it and nothing else, a dry run reports it, a second write changes nothing; pages it does not write as a literal are refused naming where they are computed, and --sidecar says to add the new page to pages',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The desk as a TypeScript config, its pages a literal of app.ts, exported;
      // the agent adds a usage board
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, ROUND_TRIP_DESK, 'ts')
        const original = await readFile(configPath, 'utf-8')
        const bundleDir = await expectPagesExport(configPath, dir)
        await addNewBoard(bundleDir, { mainHtml: '<h1 data-kit="text">Seat usage</h1>' })

        // WHEN: The canvas is read as a dry run with --new-pages
        const dry = await expectPageReport(canvasDirOf(bundleDir), configPath, [
          '--new-pages',
          '--dry-run',
        ])

        // THEN: The new page is reported, and nothing is written
        expect(reportPage(dry, USAGE).created).toEqual({ path: '/usage' })
        expect(await readFile(configPath, 'utf-8')).toBe(original)

        // WHEN: It is written back with --new-pages
        await expectPageReport(canvasDirOf(bundleDir), configPath, ['--new-pages', '--write'])

        // THEN: Everything before the last page and after the pages array is
        // byte for byte what it was: the page was appended, nothing rewritten
        const text = await readFile(configPath, 'utf-8')
        const lastPage = original.lastIndexOf(`"name": "${TICKET}"`)
        const afterPages = original.indexOf('"forms"')
        expect(lastPage).toBeGreaterThan(0)
        expect(afterPages).toBeGreaterThan(lastPage)
        expect(text.startsWith(original.slice(0, lastPage))).toBe(true)
        expect(text.endsWith(original.slice(afterPages))).toBe(true)

        // AND: No sidecar is written, and the module now declares the page
        expect(await Bun.file(join(dir, 'usage.page.json')).exists()).toBe(false)
        const module = (await import(configPath)) as {
          readonly default: { readonly pages: readonly Readonly<Record<string, unknown>>[] }
        }
        expect(module.default.pages.map((entry) => entry['name'])).toEqual([
          DASHBOARD,
          SETTINGS,
          TICKET,
          USAGE,
        ])
        expect(module.default.pages[3]).toEqual({
          name: USAGE,
          path: '/usage',
          components: [{ type: 'text', element: 'h1', content: 'Seat usage' }],
        })
        const validated = await captureCliCommand('validate', [configPath])
        expect(validated.exitCode, validated.stdout + validated.stderr).toBe(0)

        // WHEN: It is written back a second time
        const second = await importPages(canvasDirOf(bundleDir), configPath, [
          '--new-pages',
          '--write',
        ])

        // THEN: Nothing changes
        expect(second.exitCode, second.stdout + second.stderr).toBe(0)
        expect(await readFile(configPath, 'utf-8')).toBe(text)

        // GIVEN: A desk whose app.ts takes its pages from a helper module
        const helperDir = join(dir, 'helper')
        await mkdir(helperDir, { recursive: true })
        const helperConfig = join(helperDir, 'app.ts')
        const { pages, ...rest } = ROUND_TRIP_DESK
        await writeFile(
          join(helperDir, 'desk-pages.ts'),
          `export const deskPages = () => ${JSON.stringify(pages, null, 2)}\n`,
          'utf-8'
        )
        const helperSource =
          `import { deskPages } from './desk-pages'\n\n` +
          `export default {\n  ...${JSON.stringify(rest, null, 2).replaceAll('\n', '\n  ')},\n  pages: deskPages(),\n}\n`
        await writeFile(helperConfig, helperSource, 'utf-8')
        const helperBundle = await expectPagesExport(helperConfig, helperDir)
        await addNewBoard(helperBundle, { mainHtml: '<h1 data-kit="text">Seat usage</h1>' })

        // WHEN: The canvas is written back with --new-pages
        const refused = await importPages(canvasDirOf(helperBundle), helperConfig, [
          '--new-pages',
          '--write',
        ])

        // THEN: It is refused naming the line that computes the pages, and the way out
        expect(refused.exitCode).toBe(1)
        const output = refused.stdout + refused.stderr
        expect(output).toContain(`app.ts:${lineOf(helperSource, 'pages: deskPages()')}`)
        expect(output).toContain('--sidecar')
        expect(await readFile(helperConfig, 'utf-8')).toBe(helperSource)

        // WHEN: It is written with --sidecar instead
        const sidecar = await importPages(canvasDirOf(helperBundle), helperConfig, [
          '--new-pages',
          '--sidecar',
          '--write',
        ])

        // THEN: The new page is in its sidecar, and the line printed says to add it to pages
        expect(sidecar.exitCode, sidecar.stdout + sidecar.stderr).toBe(0)
        expect(await readJson(join(helperDir, 'usage.page.json'))).toEqual({
          name: USAGE,
          path: '/usage',
          components: [{ type: 'text', element: 'h1', content: 'Seat usage' }],
        })
        expect(sidecar.stdout).toContain("import usage from './usage.page.json'")
        expect(sidecar.stdout).not.toContain('in place of its inline entry')
        expect(sidecar.stdout).toMatch(/add `usage` to `pages`/)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-016: with --new-pages, writing the same canvas back a second time after it created a page changes nothing: the board is read as a drawing of the page it created, its nodes matched to the nodes it wrote',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The desk, exported; the agent adds a usage board, and it is written back
      const { configPath, bundleDir, cleanup } = await exportRoundTripDesk()
      try {
        await addNewBoard(bundleDir, {
          mainHtml:
            '<h1 data-kit="text">Seat usage</h1>' +
            '<p data-kit="text">Seats used this month: 14 of 20.</p>',
        })
        await expectPageReport(canvasDirOf(bundleDir), configPath, ['--new-pages', '--write'])
        const written = await digestOf(configPath)

        // WHEN: The same canvas is written back again, the flag still given
        const second = await expectPageReport(canvasDirOf(bundleDir), configPath, [
          '--new-pages',
          '--write',
        ])

        // THEN: The usage page is no longer new, and nothing is added to it
        const usage = reportPage(second, USAGE)
        expect(usage.created).toBeUndefined()
        expect(usage.added).toEqual([])
        expect(usage.changes).toEqual([])

        // AND: The config is byte for byte what the first write left
        expect(second.written?.bytes).toBe(0)
        expect(await digestOf(configPath)).toBe(written)
        expect(
          (await pagesOnDisk(configPath)).find((entry) => entry['name'] === USAGE)?.['components']
        ).toEqual([
          { type: 'text', element: 'h1', content: 'Seat usage' },
          { type: 'text', element: 'p', content: 'Seats used this month: 14 of 20.' },
        ])
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-017: a board of a declared page that carries no export stamp and whose nodes were added or removed is refused by name, pointing to a fresh export, in a dry run exactly as with --write, and nothing is written; the same board left in its shape still writes nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The desk, exported; the agent adds a usage board of two texts,
      // and --new-pages writes it, so `usage` is now a declared page drawn by
      // a board that carries no export stamp
      const { configPath, bundleDir, cleanup } = await exportRoundTripDesk()
      try {
        await addNewBoard(bundleDir, {
          mainHtml:
            '<h1 data-kit="text">Seat usage</h1>' +
            '<p data-kit="text">Seats used this month: 14 of 20.</p>',
        })
        await expectPageReport(canvasDirOf(bundleDir), configPath, ['--new-pages', '--write'])
        const written = await digestOf(configPath)

        // The control: written back in its shape, the unstamped board is read
        // as a drawing of its page and changes nothing, as the second write does
        const unchanged = await expectPageReport(canvasDirOf(bundleDir), configPath, ['--dry-run'])
        expect(reportPage(unchanged, USAGE).added).toEqual([])

        const reshaped = [
          {
            edit: 'a text inserted between the two',
            mainHtml:
              '<h1 data-kit="text">Seat usage</h1>' +
              '<p data-kit="text">Renews on 1 November.</p>' +
              '<p data-kit="text">Seats used this month: 14 of 20.</p>',
          },
          {
            edit: 'the second text removed',
            mainHtml: '<h1 data-kit="text">Seat usage</h1>',
          },
        ]
        for (const { edit, mainHtml } of reshaped) {
          // WHEN: The agent redraws the unstamped usage board with its nodes
          // added or removed, and the canvas is read as a dry run and written
          await addNewBoard(bundleDir, { mainHtml })
          for (const mode of ['--dry-run', '--write']) {
            const result = await importPages(canvasDirOf(bundleDir), configPath, [mode])

            // THEN: The board is refused whole, naming it and its page, and
            // pointing to a fresh export whose board carries the stamps
            expect(result.exitCode, `${edit}, ${mode}`).toBe(1)
            const output = result.stdout + result.stderr
            expect(output, `${edit}, ${mode}`).toContain(USAGE_BOARD)
            expect(output, `${edit}, ${mode}`).toContain(`the page ${USAGE}`)
            expect(output, `${edit}, ${mode}`).toContain(
              'sovrium design-system --format bundle --pages'
            )
            expect(output, `${edit}, ${mode}`).toContain('Nothing was written')
          }

          // AND: Nothing is written: no duplicate of the usage page's texts
          expect(await digestOf(configPath), edit).toBe(written)
          expect(
            (await pagesOnDisk(configPath)).find((entry) => entry['name'] === USAGE)?.[
              'components'
            ],
            edit
          ).toEqual([
            { type: 'text', element: 'h1', content: 'Seat usage' },
            { type: 'text', element: 'p', content: 'Seats used this month: 14 of 20.' },
          ])
        }
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-018: with --new-pages, a board whose page was created with one of its nodes refused and left out, written back unchanged, is refused naming that cause as well as an edit, pointing to a fresh export, in a dry run exactly as with --write, and nothing is written',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The desk, exported; the agent adds a usage board whose form
      // names one the config does not declare, and --new-pages creates the
      // page from it with that node refused and left out
      const { configPath, bundleDir, cleanup } = await exportRoundTripDesk()
      try {
        await addNewBoard(bundleDir, {
          mainHtml:
            '<h1 data-kit="text">Seat usage</h1>' +
            '<div data-kit="form" data-sovrium-form="refund"></div>' +
            '<p data-kit="text">Seats used this month: 14 of 20.</p>',
        })
        const created = await expectPageReport(canvasDirOf(bundleDir), configPath, [
          '--new-pages',
          '--write',
        ])
        expect(reportPage(created, USAGE).refused).toEqual([
          {
            node: newNode(USAGE, 1),
            code: 'UNDECLARED_REFERENCE',
            reason: expect.stringContaining('refund'),
          },
        ])
        const written = await digestOf(configPath)

        for (const mode of ['--dry-run', '--write']) {
          // WHEN: The same canvas, nothing edited, is written back again
          const result = await importPages(canvasDirOf(bundleDir), configPath, [
            '--new-pages',
            mode,
          ])

          // THEN: The board is refused whole, naming it and its page
          expect(result.exitCode, mode).toBe(1)
          const output = result.stdout + result.stderr
          expect(output, mode).toContain(USAGE_BOARD)
          expect(output, mode).toContain(`the page ${USAGE}`)

          // AND: The refusal gives the cause that fits an unedited board — the
          // nodes refused when the page was created from it — beside an edit
          expect(output, mode).toContain('nodes were added to it since')
          expect(output, mode).toContain(
            'some of its nodes were refused then and left out of the page'
          )

          // AND: It points to a fresh export, and says nothing was written
          expect(output, mode).toContain('sovrium design-system --format bundle --pages')
          expect(output, mode).toContain('Nothing was written')
        }

        // AND: Nothing is written: the page keeps the two texts it was created with
        expect(await digestOf(configPath)).toBe(written)
        expect(
          (await pagesOnDisk(configPath)).find((entry) => entry['name'] === USAGE)?.['components']
        ).toEqual([
          { type: 'text', element: 'h1', content: 'Seat usage' },
          { type: 'text', element: 'p', content: 'Seats used this month: 14 of 20.' },
        ])
      } finally {
        await cleanup()
      }
    }
  )

  // ============================================================================
  // An edit lands where the export left it: a token class is read back as the
  // value it writes, and a seeded export imported back unedited changes nothing
  // ============================================================================

  test(
    'CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-019: a spacing token’s class drawn on a board is read as the token’s value, and a layout edit written as that class reads back as no change, so a second write writes nothing',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: A home page whose stack is spaced gap-6, in an app declaring a
      // `line` (1.75rem) and a `line-two` (3.5rem) spacing step, exported
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, LINED_HOME)
        const bundleDir = await expectPagesExport(configPath, dir)

        // WHEN: On the board the designer spaces the stack with the tokens'
        // own classes, gap-line p-line md:gap-line-two, and reads it back
        await editBoardOf(page, bundleDir, HOME, [
          {
            id: homeNode(0),
            attributes: { class: 'flex flex-col gap-line p-line md:gap-line-two' },
          },
        ])
        const tokens = reportPage(
          await expectPageReport(canvasDirOf(bundleDir), configPath, ['--dry-run']),
          HOME
        )

        // THEN: Each token class is read as its step's value, none ignored
        expect(tokens.ignored).toEqual([])
        expect(tokens.changes).toHaveLength(3)
        expect(tokens.changes).toEqual(
          expect.arrayContaining([
            { node: homeNode(0), property: 'layout.gap', before: '1.5rem', after: '1.75rem' },
            { node: homeNode(0), property: 'layout.padding', after: '1.75rem' },
            { node: homeNode(0), property: 'responsive.md.gap', after: '3.5rem' },
          ])
        )

        // WHEN: The designer draws gap-7 instead, which lands on the `line`
        // step, and the canvas is written back
        await editBoardOf(page, bundleDir, HOME, [
          { id: homeNode(0), attributes: { class: 'flex flex-col gap-7' } },
        ])
        await expectPageReport(canvasDirOf(bundleDir), configPath, ['--write'])

        // THEN: The stack is written with the step's class, once
        const written = (await readJson(configPath)) as typeof LINED_HOME
        expect(written.pages[0]?.components[0]?.props.className).toBe('flex flex-col gap-line')

        // WHEN: The same canvas is read again
        const after = await digestOf(configPath)
        const again = await expectPageReport(canvasDirOf(bundleDir), configPath, ['--dry-run'])

        // THEN: It reads as no change: the written class draws what the board draws
        expect(reportPage(again, HOME).changes).toEqual([])
        expect(reportPage(again, HOME).ignored).toEqual([])
        expect(again.boards?.find((verdict) => verdict.page === HOME)?.unchanged).toBe(true)

        // AND: A second write with the same drawing writes nothing
        await expectPageReport(canvasDirOf(bundleDir), configPath, ['--write'])
        expect(await digestOf(configPath)).toBe(after)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-020: a canvas exported with --seed, imported back unedited, changes nothing on a page placing a template that draws the seeded account, while an edit inside that template is still refused',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A desk whose queue page places a shell template that greets
      // the signed-in account and lists her tickets, and a seed folder whose
      // first admin is Ines Moreau, exported with that folder
      const { dir, cleanup } = await scratch()
      try {
        const { configPath, bundleDir } = await exportSeededDesk(dir)
        const before = await digestOf(configPath)

        // WHEN: The canvas is read back, nothing edited
        const report = await expectPageReport(canvasDirOf(bundleDir), configPath, ['--dry-run'])

        // THEN: The shell placement is no edit, and every board is unchanged
        expect(reportPage(report, QUEUE_PAGE).refused).toEqual([])
        expect(reportPage(report, QUEUE_PAGE).changes).toEqual([])
        for (const verdict of report.boards ?? []) {
          expect(verdict, verdict.drawing).toEqual({
            drawing: verdict.drawing,
            page: verdict.page,
            unchanged: true,
            carried: [],
            kept: [],
            refused: [],
          })
        }

        // AND: Written back, it writes nothing
        const written = await importPages(canvasDirOf(bundleDir), configPath, ['--write'])
        expect(written.exitCode, written.stdout + written.stderr).toBe(0)
        expect(await digestOf(configPath)).toBe(before)

        // WHEN: The greeting inside the shell is rewritten on the seeded board
        const board = join(
          canvasDirOf(bundleDir),
          (await defaultBoardOf(bundleDir, QUEUE_PAGE)).file
        )
        const html = await readFile(board, 'utf-8')
        expect(html, 'the shell draws its greeting').toContain('Signed in as')
        await writeFile(board, html.replace('Signed in as', 'Logged in as'), 'utf-8')
        const edited = await expectPageReport(canvasDirOf(bundleDir), configPath, ['--dry-run'])

        // THEN: That edit is refused by the placement, as on an unseeded export
        expect(reportPage(edited, QUEUE_PAGE).refused).toEqual([
          expect.objectContaining({
            node: deskNode(QUEUE_PAGE, 0),
            code: 'TEMPLATE_EDIT_OUT_OF_SCOPE',
          }),
        ])
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-021: a canvas exported with --seed, imported back unedited, reports a board drawing a data island as unchanged with nothing ignored, while an island whose rows were redrawn is still named as not read',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The seeded desk, whose ticket board holds a grid drawn from
      // the seed folder's tickets, exported with that folder
      const { dir, cleanup } = await scratch()
      try {
        const { configPath, bundleDir } = await exportSeededDesk(dir)

        // WHEN: The canvas is read back, nothing edited
        const report = await expectPageReport(canvasDirOf(bundleDir), configPath, ['--dry-run'])

        // THEN: The ticket board is unchanged and its grid is not listed as ignored
        const boardFile = (await defaultBoardOf(bundleDir, TICKETS_PAGE)).file
        expect(report.boards?.find((verdict) => verdict.drawing === boardFile)).toEqual({
          drawing: boardFile,
          page: TICKETS_PAGE,
          unchanged: true,
          carried: [],
          kept: [],
          refused: [],
        })
        expect(reportPage(report, TICKETS_PAGE).ignored).toEqual([])

        // WHEN: A seeded row inside the grid is redrawn on the board
        const board = join(canvasDirOf(bundleDir), boardFile)
        const html = await readFile(board, 'utf-8')
        expect(html, 'the grid draws the seeded ticket').toContain(SEEDED_TICKETS[1])
        await writeFile(board, html.replace(SEEDED_TICKETS[1], 'Harbour light fixed'), 'utf-8')
        const edited = await expectPageReport(canvasDirOf(bundleDir), configPath, ['--dry-run'])

        // THEN: The island's internals are named as not read, and the board is not unchanged
        expect(reportPage(edited, TICKETS_PAGE).ignored).toEqual([
          { node: deskNode(TICKETS_PAGE, 1), reason: expect.stringContaining('never read') },
        ])
        expect(edited.boards?.find((verdict) => verdict.drawing === boardFile)?.unchanged).toBe(
          false
        )
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-022: reading a canvas exported with --seed names, in one line, the seed folder and the account its comparison drawing was made from, and a canvas exported without a seed names none',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The seeded desk, exported with its seed folder, whose first
      // admin is Ines Moreau; and the same desk exported without one
      const { dir, cleanup } = await scratch()
      try {
        const { configPath, bundleDir } = await exportSeededDesk(dir)
        const plain = await expectPagesExport(configPath, dir, 'plain')

        // WHEN: The seeded canvas is read as a dry run
        const seeded = await importPages(canvasDirOf(bundleDir), configPath, ['--dry-run'])
        expect(seeded.exitCode, seeded.stdout + seeded.stderr).toBe(0)

        // THEN: One line names the seed folder, resolved to an absolute path,
        // and the account the comparison drawing was made as
        const lines = `${seeded.stdout}\n${seeded.stderr}`
          .split('\n')
          .filter((line) => line.includes('Compared against a drawing made from the seed folder'))
        expect(lines, seeded.stdout + seeded.stderr).toHaveLength(1)
        const line = (lines[0] ?? '').trim()
        expect(line).toMatch(
          /^Compared against a drawing made from the seed folder \/.*\/seed, as ines@harbour\.example\.$/
        )

        // WHEN: The canvas exported without a seed is read
        const unseeded = await importPages(canvasDirOf(plain), configPath, ['--dry-run'])

        // THEN: It names no seed folder
        expect(unseeded.exitCode, unseeded.stdout + unseeded.stderr).toBe(0)
        expect(`${unseeded.stdout}\n${unseeded.stderr}`).not.toContain('Compared against a drawing')
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-023: a container repeated over a list draws each copy of its description list, and the canvas imported back unedited reports no change on the page',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The facts shop, exported with a seed folder whose first item
      // holds two facts, so the detail board draws the description list twice
      const { dir, cleanup } = await scratch()
      try {
        const { configPath, bundleDir } = await exportWithSeed(dir, FACTS_SHOP, FACTS_SEED)
        const board = await defaultBoardOf(bundleDir, 'detail')
        const copies = board.html.split('data-sovrium-id="detail:/components/0/children/0"')
        expect(copies.length - 1, 'the board draws the repeated list twice').toBe(2)
        const before = await digestOf(configPath)

        // WHEN: The canvas is read back, nothing edited
        const result = await importPages(canvasDirOf(bundleDir), configPath, ['--dry-run'])

        // THEN: The page reports no change, and nothing is refused
        expect(result.exitCode, result.stdout + result.stderr).toBe(0)
        expect(result.stdout + result.stderr).not.toContain('do not validate')
        const report = await expectPageReport(canvasDirOf(bundleDir), configPath, ['--dry-run'])
        expectNoChange(report, 'detail')

        // AND: The config is untouched
        expect(await digestOf(configPath)).toBe(before)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-024: a page printing the engine version, drawn by an earlier engine and imported unedited, reports no change, while a real edit on the same page is still reported',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: The about page, exported, then made to read as an earlier
      // engine drew it: every mention of the running version is the earlier one
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, VERSIONED_HOME)
        const bundleDir = await expectPagesExport(configPath, dir)
        const drawn = (await defaultBoardOf(bundleDir, VERSIONED)).html
        const version = /Built with Sovrium v([0-9][^<"\s]*)</.exec(drawn)?.[1]
        expect(version, 'the board prints the running engine version').toBeDefined()
        expect(version).not.toBe(EARLIER_ENGINE)
        await drawnByEarlierEngine(canvasDirOf(bundleDir), version ?? '')
        expect((await defaultBoardOf(bundleDir, VERSIONED)).html).toContain(
          `Built with Sovrium v${EARLIER_ENGINE}<`
        )

        // WHEN: The canvas is read back with the running engine
        const report = await expectPageReport(canvasDirOf(bundleDir), configPath, ['--dry-run'])

        // THEN: The page reports no change: only the engine differs
        expectNoChange(report, VERSIONED)

        // WHEN: The heading of the same board is reworded
        await editBoardOf(page, bundleDir, VERSIONED, [
          { id: versionedNode(0), innerHtml: 'About the north quay' },
        ])
        const edited = await expectPageReport(canvasDirOf(bundleDir), configPath, ['--dry-run'])

        // THEN: The edit is reported, and the version line is still not refused
        expect(reportPage(edited, VERSIONED).changes).toEqual([
          expect.objectContaining({
            node: versionedNode(0),
            before: 'About the quay',
            after: 'About the north quay',
          }),
        ])
        expect(reportPage(edited, VERSIONED).refused).toEqual([])
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-025: a new text drawn as a classed paragraph is written with its element and its class list, and a new link with its data-sovrium-href as its address and its class list',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: The order desk, exported with its seed folder; on the order board
      // the designer draws a muted paragraph and an underlined link to the
      // orders page in front of the description list
      const { dir, cleanup } = await scratch()
      try {
        const { configPath, bundleDir } = await exportWithSeed(dir, ORDERS_DESK, ORDERS_SEED)
        await drawBeforeDescriptionList(page, bundleDir)

        // WHEN: The canvas is written back
        await expectPageReport(canvasDirOf(bundleDir), configPath, ['--write'])

        // THEN: The paragraph is written as drawn: element p, its classes
        const container = (await componentsOf(configPath, ORDER))[0] as {
          readonly children: readonly unknown[]
        }
        expect(container.children[1]).toEqual({
          type: 'text',
          element: 'p',
          content: DRAWN_NOTE,
          props: { className: 'text-sm text-muted-foreground' },
        })

        // AND: The link leads where it was drawn to, with its classes
        expect(container.children[2]).toEqual({
          type: 'link',
          props: { href: '/orders', className: 'text-sm font-medium underline' },
          children: [DRAWN_LINK],
        })

        // AND: The nodes around them are kept, and the config still validates
        expect(container.children[0]).toEqual({
          type: 'text',
          element: 'h1',
          content: '$record.title',
        })
        expect(container.children[3]).toEqual({
          type: 'description-list',
          items: [{ term: 'Customer', field: 'customer' }],
        })
        const validated = await captureCliCommand('validate', [configPath])
        expect(validated.exitCode, validated.stdout + validated.stderr).toBe(0)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-026: right after a write that inserted nodes in front of others, the same canvas imported again reports no change, and a second write changes no byte',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: The order desk, exported with its seed folder, two nodes drawn
      // in front of its description list, and the canvas written back once
      const { dir, cleanup } = await scratch()
      try {
        const { configPath, bundleDir } = await exportWithSeed(dir, ORDERS_DESK, ORDERS_SEED)
        await drawBeforeDescriptionList(page, bundleDir)
        const first = await importPages(canvasDirOf(bundleDir), configPath, ['--write'])
        expect(first.exitCode, first.stdout + first.stderr).toBe(0)
        const written = await digestOf(configPath)

        // WHEN: The same canvas is read again, unchanged
        const again = await importPages(canvasDirOf(bundleDir), configPath, ['--dry-run'])

        // THEN: It is not refused, and the order page reports no change
        expect(again.exitCode, again.stdout + again.stderr).toBe(0)
        expect(again.stdout + again.stderr).not.toContain('do not validate')
        const report = await expectPageReport(canvasDirOf(bundleDir), configPath, ['--dry-run'])
        expectNoChange(report, ORDER)

        // WHEN: It is written back a second time
        const second = await importPages(canvasDirOf(bundleDir), configPath, ['--write'])

        // THEN: The config is byte for byte the one the first write left
        expect(second.exitCode, second.stdout + second.stderr).toBe(0)
        expect(await digestOf(configPath)).toBe(written)
      } finally {
        await cleanup()
      }
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ============================================================================

  test(
    'CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-REGRESSION: an agent iterates on a page in the canvas, checks its edit, and brings rules and copy back into the config',
    { tag: ['@regression', '@domain:cli'] },
    async ({ page }) => {
      test.setTimeout(300_000)
      const { dir, configPath, bundleDir, cleanup } = await exportRoundTripDesk()
      try {
        await test.step('CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-007: the export carries the generated guide', async () => {
          const guide = await readFile(
            join(bundleDir, 'adapters', 'claude-design', 'project', 'SOVRIUM.md'),
            'utf-8'
          )
          const map: PageNodeMap = decodeOrThrow(pageNodeMapSchema)(
            await readJson(join(bundleDir, 'pages', 'node-map.json'))
          )
          for (const row of [
            ...(map.roundTrip?.carried ?? []),
            ...(map.roundTrip?.kept ?? []),
            ...(map.roundTrip?.refused ?? []),
          ]) {
            expect(guide).toContain(row.edit)
          }
          const second = await expectPagesExport(configPath, dir, 'second')
          const canvasOf = (bundle: string) => join(bundle, 'adapters', 'claude-design')
          expect([...(await digestsOf(canvasOf(second)))]).toEqual([
            ...(await digestsOf(canvasOf(bundleDir))),
          ])
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-001: the rules are on the board, and the unedited canvas changes nothing', async () => {
          const ticket = (await defaultBoardOf(bundleDir, TICKET)).html
          expect(
            (await stampedAttribute(page, ticket, ticketNode(0), 'data-sovrium-bind')).value
          ).toBe('$record.title')
          const before = await digestOf(configPath)
          const report = await expectPageReport(canvasDirOf(bundleDir), configPath, ['--write'])
          expect(report.written?.bytes).toBe(0)
          expect(await digestOf(configPath)).toBe(before)
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-008: a dry run judges each board', async () => {
          await editBoardOf(page, bundleDir, DASHBOARD, [
            { id: dashboardNode(3), innerHtml: 'All open tickets, oldest first.' },
          ])
          const report = await expectPageReport(canvasDirOf(bundleDir), configPath, ['--dry-run'])
          const dashboardFile = (await defaultBoardOf(bundleDir, DASHBOARD)).file
          expect(
            report.boards?.find((verdict) => verdict.drawing === dashboardFile)?.carried
          ).toEqual([dashboardNode(3)])
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-002: a visibility rule comes back', async () => {
          const escalated = { record: { field: 'status', eq: 'Escalated' } }
          await editBoardOf(page, bundleDir, TICKET, [
            {
              id: ticketNode(1),
              attributes: { 'data-sovrium-visible': JSON.stringify(escalated) },
            },
          ])
          await expectPageReport(canvasDirOf(bundleDir), configPath, ['--write'])
          expect(
            nodeByKey(await componentsOf(configPath, TICKET), 'priority-banner')?.['visibility']
          ).toEqual(escalated)
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-003: a data source comes back', async () => {
          await editBoardOf(page, bundleDir, DASHBOARD, [
            {
              id: dashboardNode(5),
              attributes: { 'data-sovrium-source': JSON.stringify({ table: 'customers' }) },
            },
          ])
          await expectPageReport(canvasDirOf(bundleDir), configPath, ['--write'])
          expect(
            nodeByKey(await componentsOf(configPath, DASHBOARD), 'ticket-grid')?.['dataSource']
          ).toEqual({ table: 'customers' })
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-004: a button link comes back', async () => {
          await editBoardOf(page, bundleDir, TICKET, [
            { id: ticketNode(3), attributes: { 'data-sovrium-href': '/dashboard' } },
          ])
          await expectPageReport(canvasDirOf(bundleDir), configPath, ['--write'])
          expect(nodeByKey(await componentsOf(configPath, TICKET), 'back')?.['action']).toEqual({
            type: 'navigate',
            path: '/dashboard',
          })
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-005: a binding comes back, its sample ignored', async () => {
          await editBoardOf(page, bundleDir, DASHBOARD, [
            {
              id: dashboardNode(4),
              attributes: { 'data-sovrium-bind': 'Good to see you, $currentUser.name' },
              innerHtml: 'Good to see you, Ada',
            },
          ])
          await expectPageReport(canvasDirOf(bundleDir), configPath, ['--write'])
          expect(nodeByKey(await componentsOf(configPath, DASHBOARD), 'welcome')?.['content']).toBe(
            'Good to see you, $currentUser.name'
          )
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-006: a form reference comes back, an undeclared one is refused', async () => {
          await editBoardOf(page, bundleDir, TICKET, [
            { id: ticketNode(2), attributes: { 'data-sovrium-form': 'escalate' } },
          ])
          await expectPageReport(canvasDirOf(bundleDir), configPath, ['--write'])
          expect(nodeByKey(await componentsOf(configPath, TICKET), 'reply-form')?.['formRef']).toBe(
            'escalate'
          )
          await editBoardOf(page, bundleDir, TICKET, [
            { id: ticketNode(2), attributes: { 'data-sovrium-form': 'refund' } },
          ])
          const refused = await importPages(canvasDirOf(bundleDir), configPath, ['--write'])
          expect(refused.stdout).toContain('UNDECLARED_REFERENCE')
          const validated = await captureCliCommand('validate', [configPath])
          expect(validated.exitCode).toBe(0)
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-009: a sort or filter on an undeclared field is refused alike in a dry run and with --write', async () => {
          const before = await digestOf(configPath)
          const pointGridAt = (source: unknown) =>
            editBoardOf(page, bundleDir, DASHBOARD, [
              {
                id: dashboardNode(5),
                attributes: { 'data-sovrium-source': JSON.stringify(source) },
              },
            ])
          await pointGridAt({ table: 'tickets', sort: [{ field: 'priority', direction: 'desc' }] })
          const declared = await expectPageReport(canvasDirOf(bundleDir), configPath, ['--dry-run'])
          expect(reportPage(declared, DASHBOARD).changes).toEqual([
            expect.objectContaining({ node: dashboardNode(5), property: 'dataSource' }),
          ])
          for (const [source, field] of [
            [{ table: 'tickets', sort: [{ field: 'deadline', direction: 'asc' }] }, 'deadline'],
            [
              { table: 'tickets', filter: [{ field: 'assignee', operator: 'eq', value: 'Nadia' }] },
              'assignee',
            ],
          ] as const) {
            await pointGridAt(source)
            for (const mode of ['--dry-run', '--write']) {
              const report = await expectPageReport(canvasDirOf(bundleDir), configPath, [mode])
              const dashboard = reportPage(report, DASHBOARD)
              expect(dashboard.refused, mode).toEqual([
                {
                  node: dashboardNode(5),
                  code: 'UNDECLARED_REFERENCE',
                  reason: expect.stringContaining(field),
                },
              ])
              expect(dashboard.changes, mode).toEqual([])
            }
          }
          expect(await digestOf(configPath)).toBe(before)
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-011: a new board like an undeclared page is refused by name', async () => {
          const before = await digestOf(configPath)
          await addNewBoard(bundleDir, {
            rootAttributes: { 'data-sovrium-like': 'billing' },
            mainHtml: '<h1 data-kit="text">Seat usage</h1>',
          })
          const refused = await importPages(canvasDirOf(bundleDir), configPath, [
            '--new-pages',
            '--dry-run',
          ])
          expect(refused.exitCode).toBe(1)
          expect(refused.stdout + refused.stderr).toContain('billing')
          expect(await digestOf(configPath)).toBe(before)
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-010: a new board is reported, then created as reported', async () => {
          await addNewBoard(bundleDir, { mainHtml: '<h1 data-kit="text">Seat usage</h1>' })
          const dry = await expectPageReport(canvasDirOf(bundleDir), configPath, [
            '--new-pages',
            '--dry-run',
          ])
          expect(reportPage(dry, USAGE).created).toEqual({ path: '/usage' })
          await expectPageReport(canvasDirOf(bundleDir), configPath, ['--new-pages', '--write'])
          expect((await pagesOnDisk(configPath)).find((entry) => entry['name'] === USAGE)).toEqual({
            name: USAGE,
            path: '/usage',
            components: [{ type: 'text', element: 'h1', content: 'Seat usage' }],
          })
          expect((await captureCliCommand('validate', [configPath])).exitCode).toBe(0)
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-016: the same canvas written back again changes nothing', async () => {
          const written = await digestOf(configPath)
          const second = await expectPageReport(canvasDirOf(bundleDir), configPath, [
            '--new-pages',
            '--write',
          ])
          expect(reportPage(second, USAGE).created).toBeUndefined()
          expect(reportPage(second, USAGE).added).toEqual([])
          expect(second.written?.bytes).toBe(0)
          expect(await digestOf(configPath)).toBe(written)
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-017: the unstamped usage board, a text added, is refused by name in both modes and nothing is written', async () => {
          const written = await digestOf(configPath)
          await addNewBoard(bundleDir, {
            mainHtml:
              '<h1 data-kit="text">Seat usage</h1>' +
              '<p data-kit="text">Renews on 1 November.</p>',
          })
          for (const mode of ['--dry-run', '--write']) {
            const result = await importPages(canvasDirOf(bundleDir), configPath, [mode])
            expect(result.exitCode, mode).toBe(1)
            const output = result.stdout + result.stderr
            expect(output, mode).toContain(USAGE_BOARD)
            expect(output, mode).toContain(`the page ${USAGE}`)
            expect(output, mode).toContain('sovrium design-system --format bundle --pages')
            expect(output, mode).toContain('Nothing was written')
          }
          expect(await digestOf(configPath)).toBe(written)
          // The board back in its page's shape, for the steps that write the canvas again
          await addNewBoard(bundleDir, { mainHtml: '<h1 data-kit="text">Seat usage</h1>' })
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-018: a page created with a node refused, its board written back unchanged, is refused naming that cause', async () => {
          // A fresh export, so the board this step leaves behind writes nothing into the steps after it
          const fresh = await exportRoundTripDesk()
          try {
            await addNewBoard(fresh.bundleDir, {
              mainHtml:
                '<h1 data-kit="text">Seat usage</h1>' +
                '<div data-kit="form" data-sovrium-form="refund"></div>',
            })
            await expectPageReport(canvasDirOf(fresh.bundleDir), fresh.configPath, [
              '--new-pages',
              '--write',
            ])
            const created = await digestOf(fresh.configPath)
            const result = await importPages(canvasDirOf(fresh.bundleDir), fresh.configPath, [
              '--new-pages',
              '--write',
            ])
            expect(result.exitCode).toBe(1)
            const output = result.stdout + result.stderr
            expect(output).toContain(USAGE_BOARD)
            expect(output).toContain('some of its nodes were refused then and left out of the page')
            expect(output).toContain('sovrium design-system --format bundle --pages')
            expect(await digestOf(fresh.configPath)).toBe(created)
          } finally {
            await fresh.cleanup()
          }
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-013: the rules drawn on a new page come back, an undeclared one refused and left out', async () => {
          const customersOnly = { table: 'customers' }
          await addNewBoard(bundleDir, {
            file: 'customers/Customers.dc.html',
            page: 'customers',
            mainHtml:
              '<h1 data-kit="text" data-sovrium-bind="Customers of $currentUser.name">Customers of Ada Lovelace</h1>' +
              `<table data-kit="table" data-sovrium-source="${attributeOf(customersOnly)}"></table>` +
              '<div data-kit="form" data-sovrium-form="refund"></div>' +
              '<button data-kit="button" data-sovrium-href="/dashboard">Back to the desk</button>',
          })
          const report = await expectPageReport(canvasDirOf(bundleDir), configPath, [
            '--new-pages',
            '--write',
          ])
          expect(reportPage(report, 'customers').refused).toEqual([
            {
              node: newNode('customers', 2),
              code: 'UNDECLARED_REFERENCE',
              reason: expect.stringContaining('refund'),
            },
          ])
          expect(
            (await pagesOnDisk(configPath)).find((entry) => entry['name'] === 'customers')?.[
              'components'
            ]
          ).toEqual([
            { type: 'text', element: 'h1', content: 'Customers of $currentUser.name' },
            { type: 'table', dataSource: customersOnly },
            {
              type: 'button',
              action: { type: 'navigate', path: '/dashboard' },
              children: ['Back to the desk'],
            },
          ])
          expect(await readConfigText(configPath)).not.toContain('Ada Lovelace')
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-014: a new board at no page path is refused naming the board', async () => {
          const before = await digestOf(configPath)
          const board = await addNewBoard(bundleDir, {
            file: 'seats/Seats.dc.html',
            page: 'seats',
            rootAttributes: { 'data-sovrium-path': 'Seat Usage' },
            mainHtml: '<h1 data-kit="text">Seat usage</h1>',
          })
          const refused = await importPages(canvasDirOf(bundleDir), configPath, [
            '--new-pages',
            '--dry-run',
          ])
          expect(refused.exitCode).toBe(1)
          expect(refused.stdout + refused.stderr).toContain(board)
          expect(refused.stdout + refused.stderr).toContain('Seat Usage')
          expect(await digestOf(configPath)).toBe(before)
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-015: a TypeScript config gains the new page in its pages literal, else is refused naming where they are computed', async () => {
          const tsDir = join(dir, 'ts')
          await mkdir(tsDir, { recursive: true })
          const tsPath = await writeConfig(tsDir, ROUND_TRIP_DESK, 'ts')
          const tsBundle = await expectPagesExport(tsPath, tsDir)
          await addNewBoard(tsBundle, { mainHtml: '<h1 data-kit="text">Seat usage</h1>' })
          await expectPageReport(canvasDirOf(tsBundle), tsPath, ['--new-pages', '--write'])
          const module = (await import(tsPath)) as {
            readonly default: { readonly pages: readonly Readonly<Record<string, unknown>>[] }
          }
          expect(module.default.pages.map((entry) => entry['name'])).toEqual([
            DASHBOARD,
            SETTINGS,
            TICKET,
            USAGE,
          ])
          const text = await readFile(tsPath, 'utf-8')
          await expectPageReport(canvasDirOf(tsBundle), tsPath, ['--new-pages', '--write'])
          expect(await readFile(tsPath, 'utf-8')).toBe(text)
          const helperDir = join(dir, 'ts-helper')
          await mkdir(helperDir, { recursive: true })
          const helperConfig = join(helperDir, 'app.ts')
          const { pages, ...rest } = ROUND_TRIP_DESK
          await writeFile(
            join(helperDir, 'desk-pages.ts'),
            `export const deskPages = () => ${JSON.stringify(pages, null, 2)}\n`,
            'utf-8'
          )
          const helperSource =
            `import { deskPages } from './desk-pages'\n\n` +
            `export default {\n  ...${JSON.stringify(rest, null, 2).replaceAll('\n', '\n  ')},\n  pages: deskPages(),\n}\n`
          await writeFile(helperConfig, helperSource, 'utf-8')
          const helperBundle = await expectPagesExport(helperConfig, helperDir)
          await addNewBoard(helperBundle, { mainHtml: '<h1 data-kit="text">Seat usage</h1>' })
          const refused = await importPages(canvasDirOf(helperBundle), helperConfig, [
            '--new-pages',
            '--write',
          ])
          expect(refused.exitCode).toBe(1)
          expect(refused.stdout + refused.stderr).toContain(
            `app.ts:${lineOf(helperSource, 'pages: deskPages()')}`
          )
          expect(refused.stdout + refused.stderr).toContain('--sidecar')
          expect(await readFile(helperConfig, 'utf-8')).toBe(helperSource)
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-012: a YAML config gains the new page after its last page', async () => {
          const yamlDir = join(dir, 'yaml')
          await mkdir(yamlDir, { recursive: true })
          const yamlPath = join(yamlDir, 'app.yaml')
          const original = `# Harbour desk\n${Bun.YAML.stringify(ROUND_TRIP_DESK, null, 2)}\n`
          await writeFile(yamlPath, original, 'utf-8')
          const yamlBundle = await expectPagesExport(yamlPath, yamlDir)
          await addNewBoard(yamlBundle, { mainHtml: '<h1 data-kit="text">Seat usage</h1>' })
          await expectPageReport(canvasDirOf(yamlBundle), yamlPath, ['--new-pages', '--write'])
          const formsAt = original.indexOf('\nforms:')
          const text = await readFile(yamlPath, 'utf-8')
          expect(text.startsWith(original.slice(0, formsAt + 1))).toBe(true)
          expect(text.endsWith(original.slice(formsAt + 1))).toBe(true)
          expect((await captureCliCommand('validate', [yamlPath])).exitCode).toBe(0)
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-019: a spacing step class is read as its value, and a write landing on it reads back as no change and writes nothing again', async () => {
          const linedDir = join(dir, 'lined')
          await mkdir(linedDir, { recursive: true })
          const linedPath = await writeConfig(linedDir, LINED_HOME)
          const linedBundle = await expectPagesExport(linedPath, linedDir)
          await editBoardOf(page, linedBundle, HOME, [
            {
              id: homeNode(0),
              attributes: { class: 'flex flex-col gap-line p-line md:gap-line-two' },
            },
          ])
          const tokens = reportPage(
            await expectPageReport(canvasDirOf(linedBundle), linedPath, ['--dry-run']),
            HOME
          )
          expect(tokens.ignored).toEqual([])
          expect(tokens.changes).toEqual(
            expect.arrayContaining([
              { node: homeNode(0), property: 'layout.gap', before: '1.5rem', after: '1.75rem' },
              { node: homeNode(0), property: 'layout.padding', after: '1.75rem' },
              { node: homeNode(0), property: 'responsive.md.gap', after: '3.5rem' },
            ])
          )
          await editBoardOf(page, linedBundle, HOME, [
            { id: homeNode(0), attributes: { class: 'flex flex-col gap-7' } },
          ])
          await expectPageReport(canvasDirOf(linedBundle), linedPath, ['--write'])
          const written = (await readJson(linedPath)) as typeof LINED_HOME
          expect(written.pages[0]?.components[0]?.props.className).toBe('flex flex-col gap-line')
          const after = await digestOf(linedPath)
          const again = await expectPageReport(canvasDirOf(linedBundle), linedPath, ['--dry-run'])
          expect(again.boards?.find((verdict) => verdict.page === HOME)?.unchanged).toBe(true)
          await expectPageReport(canvasDirOf(linedBundle), linedPath, ['--write'])
          expect(await digestOf(linedPath)).toBe(after)
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-020: a seeded canvas imported back unedited changes nothing on a page placing a template, an edit inside it still refused', async () => {
          const seededDir = join(dir, 'seeded-template')
          await mkdir(seededDir, { recursive: true })
          const seeded = await exportSeededDesk(seededDir)
          const before = await digestOf(seeded.configPath)
          const report = await expectPageReport(canvasDirOf(seeded.bundleDir), seeded.configPath, [
            '--dry-run',
          ])
          expect(reportPage(report, QUEUE_PAGE).refused).toEqual([])
          expect(reportPage(report, QUEUE_PAGE).changes).toEqual([])
          for (const verdict of report.boards ?? []) {
            expect(verdict.unchanged, verdict.drawing).toBe(true)
          }
          await expectPageReport(canvasDirOf(seeded.bundleDir), seeded.configPath, ['--write'])
          expect(await digestOf(seeded.configPath)).toBe(before)
          const board = join(
            canvasDirOf(seeded.bundleDir),
            (await defaultBoardOf(seeded.bundleDir, QUEUE_PAGE)).file
          )
          const html = await readFile(board, 'utf-8')
          await writeFile(board, html.replace('Signed in as', 'Logged in as'), 'utf-8')
          const edited = await expectPageReport(canvasDirOf(seeded.bundleDir), seeded.configPath, [
            '--dry-run',
          ])
          expect(reportPage(edited, QUEUE_PAGE).refused).toEqual([
            expect.objectContaining({
              node: deskNode(QUEUE_PAGE, 0),
              code: 'TEMPLATE_EDIT_OUT_OF_SCOPE',
            }),
          ])
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-021: a seeded board drawing a data island reads as unchanged, a redrawn row still named as not read', async () => {
          const seededDir = join(dir, 'seeded-island')
          await mkdir(seededDir, { recursive: true })
          const seeded = await exportSeededDesk(seededDir)
          const boardFile = (await defaultBoardOf(seeded.bundleDir, TICKETS_PAGE)).file
          const report = await expectPageReport(canvasDirOf(seeded.bundleDir), seeded.configPath, [
            '--dry-run',
          ])
          expect(report.boards?.find((verdict) => verdict.drawing === boardFile)?.unchanged).toBe(
            true
          )
          expect(reportPage(report, TICKETS_PAGE).ignored).toEqual([])
          const board = join(canvasDirOf(seeded.bundleDir), boardFile)
          const html = await readFile(board, 'utf-8')
          await writeFile(board, html.replace(SEEDED_TICKETS[1], 'Harbour light fixed'), 'utf-8')
          const edited = await expectPageReport(canvasDirOf(seeded.bundleDir), seeded.configPath, [
            '--dry-run',
          ])
          expect(reportPage(edited, TICKETS_PAGE).ignored).toEqual([
            { node: deskNode(TICKETS_PAGE, 1), reason: expect.stringContaining('never read') },
          ])
          expect(edited.boards?.find((verdict) => verdict.drawing === boardFile)?.unchanged).toBe(
            false
          )
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-022: reading a seeded canvas names its seed folder and account in one line, an unseeded one names none', async () => {
          const namedDir = join(dir, 'seeded-named')
          await mkdir(namedDir, { recursive: true })
          const seeded = await exportSeededDesk(namedDir)
          const plain = await expectPagesExport(seeded.configPath, namedDir, 'plain')
          const read = await importPages(canvasDirOf(seeded.bundleDir), seeded.configPath, [
            '--dry-run',
          ])
          const lines = `${read.stdout}\n${read.stderr}`
            .split('\n')
            .filter((line) => line.includes('Compared against a drawing made from the seed folder'))
          expect(lines).toHaveLength(1)
          expect((lines[0] ?? '').trim()).toMatch(
            /^Compared against a drawing made from the seed folder \/.*\/seed, as ines@harbour\.example\.$/
          )
          const unseeded = await importPages(canvasDirOf(plain), seeded.configPath, ['--dry-run'])
          expect(`${unseeded.stdout}\n${unseeded.stderr}`).not.toContain(
            'Compared against a drawing'
          )
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-023: every copy a repeat draws reads as one node, and the unedited canvas reports no change', async () => {
          const factsDir = join(dir, 'facts')
          await mkdir(factsDir, { recursive: true })
          const facts = await exportWithSeed(factsDir, FACTS_SHOP, FACTS_SEED)
          const board = await defaultBoardOf(facts.bundleDir, 'detail')
          expect(
            board.html.split('data-sovrium-id="detail:/components/0/children/0"').length - 1
          ).toBe(2)
          const before = await digestOf(facts.configPath)
          const report = await expectPageReport(canvasDirOf(facts.bundleDir), facts.configPath, [
            '--dry-run',
          ])
          expectNoChange(report, 'detail')
          expect(await digestOf(facts.configPath)).toBe(before)
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-024: a page printing the engine version, drawn by an earlier engine, reads as unchanged, a real edit still reported', async () => {
          const versionedDir = join(dir, 'versioned')
          await mkdir(versionedDir, { recursive: true })
          const versionedPath = await writeConfig(versionedDir, VERSIONED_HOME)
          const versionedBundle = await expectPagesExport(versionedPath, versionedDir)
          const drawn = (await defaultBoardOf(versionedBundle, VERSIONED)).html
          const version = /Built with Sovrium v([0-9][^<"\s]*)</.exec(drawn)?.[1]
          expect(version).toBeDefined()
          await drawnByEarlierEngine(canvasDirOf(versionedBundle), version ?? '')
          expectNoChange(
            await expectPageReport(canvasDirOf(versionedBundle), versionedPath, ['--dry-run']),
            VERSIONED
          )
          await editBoardOf(page, versionedBundle, VERSIONED, [
            { id: versionedNode(0), innerHtml: 'About the north quay' },
          ])
          const edited = await expectPageReport(canvasDirOf(versionedBundle), versionedPath, [
            '--dry-run',
          ])
          expect(reportPage(edited, VERSIONED).changes).toEqual([
            expect.objectContaining({ node: versionedNode(0), after: 'About the north quay' }),
          ])
          expect(reportPage(edited, VERSIONED).refused).toEqual([])
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-025: a new paragraph is written with its element and classes, a new link with its address and classes', async () => {
          const ordersDir = join(dir, 'orders-drawn')
          await mkdir(ordersDir, { recursive: true })
          const orders = await exportWithSeed(ordersDir, ORDERS_DESK, ORDERS_SEED)
          await drawBeforeDescriptionList(page, orders.bundleDir)
          await expectPageReport(canvasDirOf(orders.bundleDir), orders.configPath, ['--write'])
          const container = (await componentsOf(orders.configPath, ORDER))[0] as {
            readonly children: readonly unknown[]
          }
          expect(container.children[1]).toEqual({
            type: 'text',
            element: 'p',
            content: DRAWN_NOTE,
            props: { className: 'text-sm text-muted-foreground' },
          })
          expect(container.children[2]).toEqual({
            type: 'link',
            props: { href: '/orders', className: 'text-sm font-medium underline' },
            children: [DRAWN_LINK],
          })
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-ROUND-TRIP-026: right after a write that inserted nodes, the same canvas reads as no change and a second write changes no byte', async () => {
          const againDir = join(dir, 'orders-again')
          await mkdir(againDir, { recursive: true })
          const orders = await exportWithSeed(againDir, ORDERS_DESK, ORDERS_SEED)
          await drawBeforeDescriptionList(page, orders.bundleDir)
          const first = await importPages(canvasDirOf(orders.bundleDir), orders.configPath, [
            '--write',
          ])
          expect(first.exitCode, first.stdout + first.stderr).toBe(0)
          const written = await digestOf(orders.configPath)
          const report = await expectPageReport(canvasDirOf(orders.bundleDir), orders.configPath, [
            '--dry-run',
          ])
          expectNoChange(report, ORDER)
          const second = await importPages(canvasDirOf(orders.bundleDir), orders.configPath, [
            '--write',
          ])
          expect(second.exitCode, second.stdout + second.stderr).toBe(0)
          expect(await digestOf(orders.configPath)).toBe(written)
        })
      } finally {
        await cleanup()
      }
    }
  )
})
