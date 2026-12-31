/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { expect, type Page } from '@playwright/test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  figmaPageDocumentSchema,
  type FigmaPageDocument,
  type FigmaPageNode,
} from '@/domain/models/api/admin/design-system/adapter-figma-pages'
import {
  pageImportReportSchema,
  type PageImportReport,
} from '@/domain/models/api/admin/design-system/page-import-report'
import { captureCliCommand } from '@/specs/fixtures/cli'

/**
 * Helpers shared by the three page round-trip specs:
 * `design-system-pages-export.spec.ts`, `design-system-pages-adapters.spec.ts`
 * and `design-system-pages-import.spec.ts`. One app, one export helper, one
 * import helper, so the three files cannot test three different round trips.
 *
 * Offline by construction, like every `sovrium design-system` command: no
 * server, no session, no network.
 */

/** The page names of {@link HARBOUR_DESK}. */
export const DASHBOARD = 'dashboard'
export const SETTINGS = 'settings'

/**
 * A support desk's two pages, written to exercise every rule of the round
 * trip at once:
 *
 * - `page-title` reads translated copy (`$t:`), so its text is in the node map
 * - `kpi-row` is a container with a base and an `md` layout, both on the
 *   spacing scale, holding two template placements (`stat-card`) with their own
 *   `$variable` values
 * - `export-csv` is a button with a variant and a size, shown to admins only
 * - `intro` is literal copy a designer may rewrite, with an entrance animation
 * - `welcome` is bound text (`$currentUser.name`)
 * - `ticket-grid` is an island bound to a table, drawn from the synthetic seed
 * - `escalations` is an island bound to a system endpoint, which the seed
 *   holds nothing for, so it draws its empty state
 *
 * The page carries a `path` and a `meta` the import must never change. The
 * settings page's nodes carry no key, so they are matched by path alone.
 */
export const HARBOUR_DESK = {
  name: 'harbour-desk',
  design: {
    spacing: { '3': '0.75rem', '4': '1rem', '6': '1.5rem', '8': '2rem', '12': '3rem' },
  },
  languages: {
    default: 'en',
    supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' }],
    translations: { en: { 'dashboard.title': 'Support overview' } },
  },
  tables: [
    {
      id: 1,
      name: 'tickets',
      // An app with no `auth` block shows a table's rows only when it opens `read` to everyone
      permissions: { read: 'all' },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        { id: 2, name: 'status', type: 'single-line-text' },
        { id: 3, name: 'priority', type: 'single-line-text' },
      ],
    },
  ],
  components: [
    {
      name: 'stat-card',
      type: 'card',
      children: [
        { type: 'text', element: 'p', content: '$label' },
        { type: 'text', element: 'p', content: '$value' },
      ],
    },
  ],
  pages: [
    {
      name: DASHBOARD,
      path: '/dashboard',
      meta: { title: 'Harbour desk', description: 'Today at the support desk' },
      components: [
        { type: 'text', key: 'page-title', element: 'h1', content: '$t:dashboard.title' },
        {
          type: 'flex',
          key: 'kpi-row',
          props: { className: 'flex flex-row gap-4 p-6' },
          responsive: { md: { props: { className: 'flex flex-row gap-8 p-6' } } },
          children: [
            {
              component: 'stat-card',
              key: 'kpi-open',
              vars: { label: 'Open tickets', value: '42' },
            },
            {
              component: 'stat-card',
              key: 'kpi-resolved',
              vars: { label: 'Resolved today', value: '17' },
            },
          ],
        },
        {
          type: 'button',
          key: 'export-csv',
          variant: 'outline',
          size: 'sm',
          visibility: { roles: ['admin'] },
          children: ['Export CSV'],
        },
        {
          type: 'text',
          key: 'intro',
          element: 'p',
          content: 'Every open ticket, newest first.',
          interactions: { entrance: { animation: 'fadeIn' } },
        },
        { type: 'text', key: 'welcome', element: 'p', content: 'Welcome back, $currentUser.name' },
        {
          type: 'table',
          key: 'ticket-grid',
          dataSource: { table: 'tickets' },
          columns: [{ field: 'title' }, { field: 'status' }],
        },
        {
          type: 'table',
          key: 'escalations',
          dataSource: { system: { endpoint: '/api/admin/users' } },
          columns: [{ field: 'email' }],
        },
      ],
    },
    {
      name: SETTINGS,
      path: '/settings',
      components: [
        { type: 'text', element: 'h1', content: 'Settings' },
        { type: 'button', variant: 'default', children: ['Save changes'] },
      ],
    },
  ],
} as const

/**
 * The support desk with its settings page framed by a `desk-panel` template:
 * a card whose header holds an `actions` named slot and whose body is the
 * default slot. The heading and the save button are the PAGE's components,
 * passed to the two slots, so a design tool must see them as page nodes it
 * may edit, inside a placement it may not edit inside.
 */
export const SLOTTED_DESK = {
  ...HARBOUR_DESK,
  components: [
    ...HARBOUR_DESK.components,
    {
      name: 'desk-panel',
      type: 'card',
      inputs: { actions: { kind: 'slot' } },
      children: [
        {
          type: 'flex',
          props: { className: 'flex flex-row gap-4' },
          children: [
            { type: 'text', element: 'p', content: 'Desk settings' },
            {
              type: 'flex',
              props: { className: 'flex flex-row gap-3' },
              children: '$slots.actions',
            },
          ],
        },
        { type: 'container', children: '$children' },
      ],
    },
  ],
  pages: [
    HARBOUR_DESK.pages[0],
    {
      name: SETTINGS,
      path: '/settings',
      components: [
        {
          component: 'desk-panel',
          key: 'settings-panel',
          slots: { actions: [{ type: 'button', variant: 'default', children: ['Save changes'] }] },
          children: [{ type: 'text', element: 'h1', content: 'Settings' }],
        },
      ],
    },
  ],
} as const

/** The dashboard's code block in {@link SIGNED_IN_DESK}: the command an agent runs to start the desk. */
export const START_COMMAND = 'sovrium start harbour-desk.yaml'

/**
 * The support desk as most real apps are written: it has sign-in, its settings
 * page is closed to everyone but admins (`access`), and its dashboard ends on a
 * code block showing the command that starts the desk.
 *
 * A page export draws every page as the synthetic sample admin, so the closed
 * page is drawn like the open one; and a code block is a node like any other,
 * so it is stamped, drawn by every design tool, and read back unchanged.
 */
export const SIGNED_IN_DESK = {
  ...HARBOUR_DESK,
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  pages: [
    {
      ...HARBOUR_DESK.pages[0],
      components: [
        ...HARBOUR_DESK.pages[0].components,
        { type: 'code', key: 'start-command', props: { language: 'bash' }, content: START_COMMAND },
      ],
    },
    { ...HARBOUR_DESK.pages[1], access: { require: ['admin'], redirectTo: '/login' } },
  ],
} as const

/** The page names of {@link QUEUE_DESK}. */
export const QUEUE = 'queue'
export const RECORDS = 'records'

/**
 * The support desk's ticket queue, written to check what a designer sees of
 * the data a page draws, and where its links lead:
 *
 * - `all-tickets` is a table bound to `tickets` with no columns of its own,
 *   `open-list` a list and `board` a kanban grouped by status, all drawn from
 *   the synthetic seed of the table's three text fields
 * - `views` is a tabs node with two panels, `open` shown and `closed` hidden
 * - `to-records` links to a page of the app, `to-docs` to another site, and
 *   `to-views` to a fragment of this page
 *
 * `records` is the routed page (`/records/:table`) whose grid reads the table
 * its address names, so it is drawn at the address of a declared table.
 */
export const QUEUE_DESK = {
  name: 'harbour-desk',
  tables: HARBOUR_DESK.tables,
  pages: [
    {
      name: QUEUE,
      path: '/queue',
      components: [
        { type: 'table', key: 'all-tickets', dataSource: { table: 'tickets' } },
        { type: 'list', key: 'open-list', dataSource: { table: 'tickets' } },
        {
          type: 'kanban',
          key: 'board',
          dataSource: { table: 'tickets' },
          kanbanGroupBy: { field: 'status' },
        },
        {
          type: 'tabs',
          key: 'views',
          defaultTab: 'open',
          panels: [
            { id: 'open', label: 'Open' },
            { id: 'closed', label: 'Closed' },
          ],
          children: [
            { type: 'text', element: 'p', content: 'Every ticket still waiting on an agent.' },
            { type: 'text', element: 'p', content: 'Every ticket solved this week.' },
          ],
        },
        {
          type: 'link',
          key: 'to-records',
          props: { href: '/records/tickets' },
          children: ['All ticket records'],
        },
        {
          type: 'link',
          key: 'to-docs',
          props: { href: 'https://sovrium.com/en/docs' },
          children: ['Sovrium documentation'],
        },
        { type: 'link', key: 'to-views', props: { href: '#views' }, children: ['Jump to views'] },
      ],
    },
    {
      name: RECORDS,
      path: '/records/:table',
      components: [{ type: 'table', key: 'grid', dataSource: { table: '$param.table' } }],
    },
  ],
} as const

/** The path id of a queue page node. */
export const queueNode = (...segments: readonly (string | number)[]): string =>
  `${QUEUE}:/components/${segments.join('/')}`

/** The path id of a settings page node. */
export const settingsNode = (...segments: readonly (string | number)[]): string =>
  `${SETTINGS}:/components/${segments.join('/')}`

/** The path id of the dashboard's top-level node at `index`. */
export const dashboardNode = (index: number, ...rest: readonly (string | number)[]): string =>
  `${DASHBOARD}:/components/${[index, ...rest].join('/')}`

/** A scratch directory for one spec, with its cleanup. */
export async function scratch(): Promise<{
  readonly dir: string
  readonly cleanup: () => Promise<void>
}> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-ds-pages-'))
  return { dir, cleanup: () => rm(dir, { recursive: true, force: true }) }
}

/** Write a config into a directory, as JSON, YAML (by JSON, a YAML subset) or TypeScript. */
export async function writeConfig(
  dir: string,
  config: unknown,
  extension: 'json' | 'yaml' | 'ts' = 'json'
): Promise<string> {
  const path = join(dir, `app.${extension}`)
  const json = JSON.stringify(config, null, 2)
  await writeFile(path, extension === 'ts' ? `export default ${json}\n` : `${json}\n`, 'utf-8')
  return path
}

/** Export the bundle of a config, with or without its pages, into `<dir>/<name>`. */
export async function exportBundle(
  configPath: string,
  dir: string,
  options: { readonly pages: boolean; readonly name?: string; readonly extra?: readonly string[] }
): Promise<{
  readonly bundleDir: string
  readonly result: Awaited<ReturnType<typeof captureCliCommand>>
}> {
  const bundleDir = join(dir, options.name ?? 'design-system')
  const result = await captureCliCommand('design-system', [
    configPath,
    '--format',
    'bundle',
    ...(options.pages ? ['--pages'] : []),
    ...(options.extra ?? []),
    '--output',
    bundleDir,
  ])
  return { bundleDir, result }
}

/** Export with `--pages`, asserting it succeeded. */
export async function expectPagesExport(
  configPath: string,
  dir: string,
  name?: string
): Promise<string> {
  const { bundleDir, result } = await exportBundle(configPath, dir, { pages: true, name })
  expect(result.exitCode, `the pages export failed:\n${result.stdout}${result.stderr}`).toBe(0)
  return bundleDir
}

/** Run `sovrium design-system import <source> --pages --config <config>` with more arguments. */
export async function importPages(
  source: string,
  configPath: string,
  args: readonly string[] = []
): Promise<Awaited<ReturnType<typeof captureCliCommand>>> {
  return captureCliCommand('design-system', [
    'import',
    source,
    '--pages',
    '--config',
    configPath,
    ...args,
  ])
}

/** Import with `--json`, asserting it succeeded, and decode the report. */
export async function expectPageReport(
  source: string,
  configPath: string,
  args: readonly string[] = []
): Promise<PageImportReport> {
  const result = await importPages(source, configPath, [...args, '--json'])
  expect(result.exitCode, `the page import failed:\n${result.stdout}${result.stderr}`).toBe(0)
  return decodeOrThrow(pageImportReportSchema)(JSON.parse(result.stdout))
}

/** The one page of a report, by name. */
export const reportPage = (report: PageImportReport, name: string) => {
  const page = report.pages.find((candidate) => candidate.name === name)
  expect(page, `the report holds no page ${name}`).toBeDefined()
  return page as NonNullable<typeof page>
}

/** Every file under a directory, `/`-separated and relative to it, sorted. */
export async function listFiles(root: string): Promise<readonly string[]> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true })
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(root, join(entry.parentPath, entry.name)).split('\\').join('/'))
    .toSorted()
}

/** The JSON a file holds. */
export async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, 'utf-8')) as unknown
}

/** The SHA-256 of some bytes, lower-case hex. */
export const sha256Of = (bytes: Uint8Array): string =>
  createHash('sha256').update(bytes).digest('hex')

/** The SHA-256 of every file of a directory, by relative path. */
export async function digestsOf(root: string): Promise<ReadonlyMap<string, string>> {
  const files = await listFiles(root)
  const digests = await Promise.all(
    files.map(async (path) => [path, sha256Of(await readFile(join(root, path)))] as const)
  )
  return new Map(digests)
}

/** Where the Figma page document of a page is, inside a bundle. */
export const figmaPagePath = (bundleDir: string, page: string): string =>
  join(bundleDir, 'adapters', 'figma', 'pages', `${page}.figma.json`)

/** Read and decode the Figma page document of a page. */
export async function readFigmaPage(bundleDir: string, page: string): Promise<FigmaPageDocument> {
  return decodeOrThrow(figmaPageDocumentSchema)(await readJson(figmaPagePath(bundleDir, page)))
}

/** A mutable copy of a Figma page document, for a spec to edit as a designer would. */
export type MutableNode = Omit<
  { -readonly [K in keyof FigmaPageNode]: FigmaPageNode[K] },
  'children'
> & {
  children: MutableNode[]
}
type MutableBoard = { breakpoint: string; width: number; nodes: MutableNode[] }
export type EditableFigmaPage = Omit<FigmaPageDocument, 'boards'> & { boards: MutableBoard[] }

/**
 * Edit the Figma page document of a page in place, as the Sovrium plugin
 * would write it back after a designer's edit, re-validating it against its
 * contract so a spec can never hand the import a document the plugin could not
 * have written.
 */
export async function editFigmaPage(
  bundleDir: string,
  page: string,
  edit: (document: EditableFigmaPage) => void
): Promise<string> {
  const path = figmaPagePath(bundleDir, page)
  const document = structuredClone(await readFigmaPage(bundleDir, page)) as EditableFigmaPage
  edit(document)
  decodeOrThrow(figmaPageDocumentSchema)(document)
  await writeFile(path, `${JSON.stringify(document, null, 2)}\n`, 'utf-8')
  return path
}

/** The board of a breakpoint (`base`, `md`, …). */
export const boardOf = (document: EditableFigmaPage, breakpoint: string): MutableBoard => {
  const board = document.boards.find((candidate) => candidate.breakpoint === breakpoint)
  expect(board, `the Figma page has no ${breakpoint} board`).toBeDefined()
  return board as MutableBoard
}

/** Every layer of a list of layers, depth first. */
const layersOf = (nodes: readonly MutableNode[]): readonly MutableNode[] =>
  nodes.flatMap((node) => [node, ...layersOf(node.children)])

/** The layer drawn from a node, by its path id, on a board. */
export const layerOf = (board: MutableBoard, id: string): MutableNode => {
  const layer = layersOf(board.nodes).find((candidate) => candidate.sovrium?.id === id)
  expect(layer, `no layer of the ${board.breakpoint} board is tagged ${id}`).toBeDefined()
  return layer as MutableNode
}

/** The list that holds a layer, and its index in it, on a board. */
export const parentListOf = (
  board: MutableBoard,
  id: string
): { readonly list: MutableNode[]; readonly index: number } => {
  const search = (list: MutableNode[]): { list: MutableNode[]; index: number } | undefined => {
    const index = list.findIndex((candidate) => candidate.sovrium?.id === id)
    if (index >= 0) return { list, index }
    return list.reduce<{ list: MutableNode[]; index: number } | undefined>(
      (found, node) => found ?? search(node.children),
      undefined
    )
  }
  const found = search(board.nodes)
  expect(found, `no layer of the ${board.breakpoint} board is tagged ${id}`).toBeDefined()
  return found as { list: MutableNode[]; index: number }
}

/** Every layer of every board of a document. */
export const allLayersOf = (document: FigmaPageDocument): readonly FigmaPageNode[] => {
  const walk = (nodes: readonly FigmaPageNode[]): readonly FigmaPageNode[] =>
    nodes.flatMap((node) => [node, ...walk(node.children)])
  return document.boards.flatMap((board) => walk(board.nodes))
}

/** The dashboard page entry of a JSON config file, as it is on disk. */
export async function dashboardEntryOf(configPath: string): Promise<{
  readonly path: string
  readonly meta?: unknown
  readonly components: readonly Record<string, unknown>[]
}> {
  const config = (await readJson(configPath)) as {
    pages: readonly { name: string; path: string; components: Record<string, unknown>[] }[]
  }
  const page = config.pages.find((candidate) => candidate.name === DASHBOARD)
  expect(page, 'the config holds no dashboard page').toBeDefined()
  return page as NonNullable<typeof page>
}

/** The first node of a page entry whose `key` is `key`, at any depth. */
export const nodeByKey = (
  components: readonly unknown[],
  key: string
): Record<string, unknown> | undefined => {
  for (const node of components) {
    if (typeof node !== 'object' || node === null) continue
    const record = node as Record<string, unknown>
    if (record['key'] === key) return record
    const children = Array.isArray(record['children']) ? (record['children'] as unknown[]) : []
    const found = nodeByKey(children, key)
    if (found !== undefined) return found
  }
  return undefined
}

/** Every `key` of a page entry, depth first. */
export const keysOf = (components: readonly unknown[]): readonly string[] =>
  components.flatMap((node) => {
    if (typeof node !== 'object' || node === null) return []
    const record = node as Record<string, unknown>
    const own = typeof record['key'] === 'string' ? [record['key']] : []
    const children = Array.isArray(record['children']) ? (record['children'] as unknown[]) : []
    return [...own, ...keysOf(children)]
  })

/** One edit to one stamped element of a canvas board. */
export interface StampedEdit {
  /** The `data-sovrium-id` of the element. */
  readonly id: string
  /** Attributes to set on it, `null` removing one. */
  readonly attributes?: Readonly<Record<string, string | null>>
  /** Markup to put in place of its children. */
  readonly innerHtml?: string
}

/**
 * Edit stamped elements of a canvas board the way a designer or an agent
 * edits the `.dc.html` source, without running the board's scripts, and
 * return the board's new markup. With no edit it returns the board as a
 * browser re-serialises it, which is the same drawing in other bytes.
 */
export async function editStampedBoard(
  page: Page,
  html: string,
  edits: readonly StampedEdit[]
): Promise<string> {
  return page.evaluate(
    ({ source, all }) => {
      const doc = new DOMParser().parseFromString(source, 'text/html')
      for (const edit of all) {
        const element = doc.querySelector(`[data-sovrium-id="${edit.id}"]`)
        if (element === null) throw new Error(`no element is stamped ${edit.id}`)
        for (const [name, value] of Object.entries(edit.attributes ?? {})) {
          if (value === null) element.removeAttribute(name)
          else element.setAttribute(name, value)
        }
        if (edit.innerHtml !== undefined) element.innerHTML = edit.innerHtml
      }
      return `<!doctype html>\n${doc.documentElement.outerHTML}`
    },
    { source: html, all: edits }
  )
}
