/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { readJson } from './_design-system-pages'

/**
 * The harbour master's console: the app the seeded, per-state and prototype
 * criteria of `design-system-pages-export.spec.ts` export. It is written to
 * hold, in one config, every data source a page can read and every state a
 * page can be in:
 *
 * - `vessels` is a declared table the seed folder covers, with a record page
 *   (`/vessels/:id`), a write-only radio key, a user field naming the skipper,
 *   and a count of the vessel's incidents; `berths` is a declared table the
 *   seed folder does NOT cover, so it stays on the synthetic seed
 * - `fleet` lists the vessels (searchable, sortable, paged by 2), the berths,
 *   the vessels the signed-in skipper owns, and greets the reader by name; its
 *   shell carries a sidebar, a theme toggle, a row menu and a dialog
 * - `vessel` is gated three ways: a `tab` query (default `details`), a record
 *   rule on `status`, and an admin-only section
 * - `account` reads the reader's API keys and `device` a system endpoint
 * - `log-call` is a two-step form with validation, prefilled and locked from
 *   the vessel it is opened on, redirecting to `/fleet` on success
 * - `/404` and `/login` are the app's own not-found and sign-in pages
 */
export const HARBOUR_CONSOLE = {
  name: 'harbour-console',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    roles: [{ name: 'skipper' }],
  },
  tables: [
    {
      id: 1,
      name: 'vessels',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text', required: true },
        { id: 2, name: 'call_sign', type: 'single-line-text' },
        { id: 3, name: 'status', type: 'single-line-text' },
        { id: 4, name: 'radio_key', type: 'single-line-text', writeOnly: true },
        { id: 5, name: 'skipper', type: 'user' },
        { id: 6, name: 'last_seen', type: 'datetime' },
        {
          id: 7,
          name: 'incidents',
          type: 'relationship',
          relatedTable: 'incidents',
          relationType: 'one-to-many',
          foreignKey: 'vessel',
        },
        { id: 8, name: 'open_incidents', type: 'count', relationshipField: 'incidents' },
      ],
      permissions: {
        read: 'authenticated',
        create: ['admin', 'skipper'],
        update: ['admin', 'skipper'],
        delete: ['admin'],
      },
    },
    {
      id: 2,
      name: 'incidents',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        {
          id: 2,
          name: 'vessel',
          type: 'relationship',
          relatedTable: 'vessels',
          relationType: 'many-to-one',
          displayField: 'name',
        },
      ],
    },
    {
      id: 3,
      name: 'berths',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text', required: true },
        { id: 2, name: 'quay', type: 'single-line-text' },
      ],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'log-call',
      title: 'Log a radio call',
      layout: 'multi-step',
      access: { require: 'authenticated' },
      submitTo: { table: 'incidents' },
      onSuccess: { type: 'redirect', url: '/fleet' },
      fields: [
        {
          kind: 'table-field',
          column: 'title',
          required: true,
          label: 'What happened',
        },
        { kind: 'table-field', column: 'vessel', label: 'Vessel' },
        {
          kind: 'standalone',
          name: 'reporter_email',
          inputType: 'email',
          required: true,
          label: 'Your email',
        },
      ],
      steps: [
        { id: 'call', title: 'The call', fields: ['title', 'vessel'] },
        { id: 'reporter', title: 'Who reports it', fields: ['reporter_email'] },
      ],
    },
    {
      id: 2,
      name: 'register-vessel',
      title: 'Register a vessel',
      access: { require: 'authenticated' },
      submitTo: { table: 'vessels' },
      onSuccess: { type: 'redirect', url: '/vessels/$record.id' },
      fields: [
        { kind: 'table-field', column: 'name', required: true, label: 'Name' },
        { kind: 'table-field', column: 'call_sign', label: 'Call sign' },
      ],
    },
    {
      id: 3,
      name: 'report-whale',
      title: 'Report a whale sighting',
      access: { require: 'authenticated' },
      submitTo: { automation: 'whale-sighting' },
      onSuccess: { type: 'message', message: 'Sighting sent to the coastguard' },
      fields: [
        {
          kind: 'standalone',
          name: 'position',
          inputType: 'short-text',
          required: true,
          label: 'Position',
        },
      ],
    },
  ],
  automations: [
    {
      name: 'whale-sighting',
      trigger: { type: 'form', form: 'report-whale' },
      actions: [
        {
          name: 'logSighting',
          type: 'record',
          operator: 'create',
          props: { table: 'berths', data: { name: 'Whale at {{trigger.data.position}}' } },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'fleet',
      path: '/fleet',
      meta: { title: 'Fleet' },
      access: { require: 'authenticated', redirectTo: '/login' },
      components: [
        {
          type: 'sidebar',
          key: 'shell',
          props: { id: 'harbour-sidebar' },
          groups: [
            {
              label: 'Harbour',
              items: [
                { label: 'Fleet', href: '/fleet' },
                { label: 'Account', href: '/account' },
              ],
            },
          ],
        },
        { type: 'theme-toggle', key: 'theme' },
        { type: 'text', key: 'greeting', element: 'p', content: 'On watch: $currentUser.name' },
        {
          type: 'search-input',
          key: 'vessel-search',
          placeholder: 'Search vessels',
          publishes: { bindTo: 'vessels', param: 'q' },
        },
        {
          type: 'table',
          key: 'all-vessels',
          dataSource: { table: 'vessels', bindTo: 'vessels', sharedFilter: {} },
          columns: [
            { field: 'name', label: 'Vessel' },
            { field: 'call_sign', label: 'Call sign' },
            { field: 'status', label: 'Status' },
            {
              type: 'actions',
              label: 'Actions',
              actions: [
                {
                  label: 'Delete',
                  action: { type: 'crud', operation: 'delete', table: 'vessels' },
                },
              ],
            },
          ],
          rowActions: { display: 'menu' },
          onRowClick: { type: 'navigate', path: '/vessels/$record.id' },
          pagination: { pageSize: 2 },
        },
        {
          type: 'table',
          key: 'my-vessels',
          dataSource: {
            table: 'vessels',
            filter: [{ field: 'skipper', operator: 'eq', value: '$currentUser.id' }],
          },
          columns: [{ field: 'name' }],
        },
        {
          type: 'table',
          key: 'berth-list',
          dataSource: { table: 'berths' },
          columns: [{ field: 'name' }, { field: 'quay' }],
        },
        {
          type: 'dropdown-menu',
          key: 'fleet-menu',
          props: {
            id: 'fleet-menu',
            triggerLabel: 'Fleet actions',
            menuItems: [{ label: 'Export manifest' }, { label: 'Archive season' }],
          },
        },
        {
          type: 'button',
          key: 'open-help',
          variant: 'outline',
          action: { action: 'openDialog', component: 'radio-help' },
          children: ['Radio procedure'],
        },
        {
          type: 'dialog',
          key: 'radio-help',
          props: { id: 'radio-help', title: 'Radio procedure' },
          children: [
            { type: 'text', element: 'p', content: 'Call the harbour master on channel 12.' },
          ],
        },
        {
          type: 'link',
          key: 'to-register',
          props: { href: '/register-vessel' },
          children: ['Register a vessel'],
        },
        {
          type: 'link',
          key: 'to-whale',
          props: { href: '/whale' },
          children: ['Report a whale'],
        },
        {
          type: 'image',
          key: 'quay-photo',
          props: {
            src: 'https://images.harbour.example/north-quay.png',
            alt: 'The north quay at dawn',
            width: 320,
            height: 180,
          },
        },
        {
          type: 'link',
          key: 'to-tide-tables',
          props: { href: 'https://tides.harbour.example/today' },
          children: ['Tide tables'],
        },
      ],
    },
    {
      name: 'vessel',
      path: '/vessels/:id',
      meta: { title: 'Vessel' },
      access: { require: 'authenticated', redirectTo: '/login' },
      query: { tab: { default: 'details', enum: ['details', 'history'] } },
      dataSource: { table: 'vessels', mode: 'single', param: 'id' },
      components: [
        { type: 'text', key: 'vessel-name', element: 'h1', content: '$record.name' },
        {
          type: 'description-list',
          key: 'facts',
          items: [
            { term: 'Call sign', detail: '$record.call_sign' },
            { term: 'Status', detail: '$record.status' },
            { term: 'Open incidents', detail: '$record.open_incidents' },
            { term: 'Last seen', detail: '$record.last_seen', format: 'day-relative-time' },
            { term: 'Radio key', detail: '$record.radio_key' },
          ],
        },
        {
          type: 'container',
          key: 'adrift-banner',
          visibility: { record: { field: 'status', eq: 'Adrift' } },
          children: [{ type: 'text', element: 'p', content: 'This vessel is adrift.' }],
        },
        {
          type: 'container',
          key: 'moored-banner',
          visibility: { record: { field: 'status', eq: 'Moored' } },
          children: [{ type: 'text', element: 'p', content: 'This vessel is moored.' }],
        },
        {
          type: 'container',
          key: 'details-panel',
          visibility: { query: { name: 'tab', eq: 'details' } },
          children: [{ type: 'text', element: 'p', content: 'Hull and crew details' }],
        },
        {
          type: 'container',
          key: 'history-panel',
          visibility: { query: { name: 'tab', eq: 'history' } },
          children: [{ type: 'text', element: 'p', content: 'Voyage history' }],
        },
        {
          type: 'container',
          key: 'harbour-master-tools',
          visibility: { roles: ['admin'] },
          children: [{ type: 'text', element: 'p', content: 'Harbour master tools' }],
        },
        {
          type: 'button',
          key: 'stop-vessel',
          variant: 'destructive',
          action: {
            type: 'crud',
            operation: 'update',
            table: 'vessels',
            data: { status: 'Stopped' },
          },
          children: ['Stop the vessel'],
        },
        {
          type: 'link',
          key: 'to-history',
          props: { href: '?tab=history' },
          children: ['Past voyages'],
        },
        {
          type: 'form',
          key: 'log-call-form',
          formRef: 'log-call',
          inlinePrefill: { prefill: { vessel: '$record.id' }, lockPrefill: true },
        },
      ],
    },
    {
      name: 'account',
      path: '/account',
      meta: { title: 'Account' },
      access: { require: 'authenticated', redirectTo: '/login' },
      components: [
        { type: 'text', element: 'h1', content: 'Your API keys' },
        {
          type: 'table',
          key: 'api-keys',
          dataSource: { auth: 'apiKeys' },
          columns: [{ field: 'name' }, { field: 'prefix' }],
        },
      ],
    },
    {
      name: 'device',
      path: '/device/:code',
      meta: { title: 'Pair a device' },
      access: { require: 'authenticated', redirectTo: '/login' },
      components: [
        { type: 'text', element: 'h1', content: 'Pair a device' },
        {
          type: 'table',
          key: 'pairing',
          dataSource: {
            system: {
              endpoint: '/api/auth/device?user_code=:code',
              param: 'code',
              idKey: 'user_code',
            },
          },
          columns: [
            { field: 'user_code', label: 'Code' },
            { field: 'client_name', label: 'Device' },
          ],
        },
      ],
    },
    {
      name: 'register',
      path: '/register-vessel',
      meta: { title: 'Register a vessel' },
      access: { require: 'authenticated', redirectTo: '/login' },
      components: [{ type: 'form', key: 'register-form', formRef: 'register-vessel' }],
    },
    {
      name: 'whale',
      path: '/whale',
      meta: { title: 'Whale sighting' },
      access: { require: 'authenticated', redirectTo: '/login' },
      components: [{ type: 'form', key: 'whale-form', formRef: 'report-whale' }],
    },
    {
      name: 'ledger',
      path: '/ledger',
      meta: { title: 'Harbour ledger' },
      access: { require: ['admin'], redirectTo: '/login' },
      components: [{ type: 'text', element: 'h1', content: 'Harbour dues ledger' }],
    },
    {
      name: 'not-found',
      path: '/404',
      meta: { title: 'Not found' },
      components: [{ type: 'text', element: 'h1', content: 'No such berth in this harbour' }],
    },
    {
      name: 'server-error',
      path: '/500',
      meta: { title: 'Rough sea' },
      components: [{ type: 'text', element: 'h1', content: 'The harbour console hit rough water' }],
    },
    {
      name: 'login',
      path: '/login',
      meta: { title: 'Sign in' },
      components: [{ type: 'text', element: 'h1', content: 'Sign in to the harbour console' }],
    },
  ],
} as const

/** The day every seeded `{{today…}}` resolves against in these specs, and the export clock. */
export const HARBOUR_NOW = '2026-10-22T12:00:00Z'

/** The radio key seeded on a vessel: a secret that must never leave the seed folder. */
export const SEEDED_RADIO_KEY = 'rk-live-9f3c2a7e51'

/** The password `users.yaml` gives the harbour master: it must never reach a bundle. */
export const SEEDED_ADMIN_PASSWORD = 'ada-seed-password-2026'

/** The three vessels the seed folder holds, in file order. */
export const SEEDED_VESSELS = ['Kestrel Dawn', 'Marlow Tug Seven', 'Saint-Malo Pilot'] as const

/**
 * The seed folder a designer is handed: three vessels (the first skippered by
 * the harbour master, adrift, with two incidents and a radio key), the two
 * incidents, two sign-in accounts, one API key and one device pairing. No
 * berth is seeded.
 */
export const HARBOUR_SEED: Readonly<Record<string, string>> = {
  'users.yaml': `users:
  - email: ada@harbour.example
    name: Ada Martin
    role: admin
    password: ${SEEDED_ADMIN_PASSWORD}
  - email: bruno@harbour.example
    name: Bruno Lefebvre
    role: skipper
    password: bruno-seed-password-2026
`,
  'vessels.yaml': `records:
  - key: kestrel
    fields:
      name: ${SEEDED_VESSELS[0]}
      call_sign: FKD-221
      status: Adrift
      radio_key: ${SEEDED_RADIO_KEY}
      skipper: '@user:ada@harbour.example'
      last_seen: '{{today-1d}}'
  - key: marlow
    fields:
      name: ${SEEDED_VESSELS[1]}
      call_sign: MTS-007
      status: Moored
      skipper: '@user:bruno@harbour.example'
      last_seen: '{{today-3d}}'
  - key: pilot
    fields:
      name: ${SEEDED_VESSELS[2]}
      call_sign: SMP-150
      status: Moored
      last_seen: '{{today-7d}}'
`,
  'incidents.yaml': `records:
  - key: fender
    fields:
      title: Fender torn on the north quay
      vessel: '@vessels.kestrel'
  - key: engine
    fields:
      title: Engine cut out off the breakwater
      vessel: '@vessels.kestrel'
`,
  'auth/apiKeys.yaml': `records:
  - name: CI deploy
    prefix: sov_ci
`,
  'system/device.yaml': `records:
  - user_code: WDJB-MJHT
    client_name: Wheelhouse tablet
`,
}

/** Write a seed folder of `files` (paths relative to it) under `<dir>/<name>`, returning its path. */
export async function writeSeedFolder(
  dir: string,
  files: Readonly<Record<string, string>>,
  name = 'seed'
): Promise<string> {
  const root = join(dir, name)
  for (const [path, text] of Object.entries(files)) {
    const target = join(root, path)
    await mkdir(join(target, '..'), { recursive: true })
    await writeFile(target, text, 'utf-8')
  }
  return root
}

/** Where a bundle's Claude Design canvas is. */
export const canvasDirOf = (bundleDir: string): string =>
  join(bundleDir, 'adapters', 'claude-design', 'canvas')

/** One board of a canvas index, as `canvas.json` lists it. */
export interface CanvasBoardEntry {
  readonly page: string
  readonly title: string
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
  readonly is_interactive?: boolean
}

/** The parts of a canvas index these specs read. */
export interface CanvasIndex {
  readonly title: string
  readonly pages: readonly { readonly id: string; readonly name: string }[]
  readonly boards: Readonly<Record<string, CanvasBoardEntry>>
  readonly order: readonly string[]
  readonly notes: Readonly<
    Record<string, { readonly x: number; readonly y: number; readonly text: string }>
  >
}

/** Read a bundle's canvas index. */
export async function readCanvas(bundleDir: string): Promise<CanvasIndex> {
  return (await readJson(join(canvasDirOf(bundleDir), 'canvas.json'))) as CanvasIndex
}

/** A board of the canvas: its file (relative to the canvas), its index entry and its markup. */
export interface DrawnBoard {
  readonly file: string
  readonly entry: CanvasBoardEntry
  readonly html: string
  /** The `data-sovrium-state` of its root, absent on a page's default board. */
  readonly state: string | undefined
}

/** The opening tag of a board's root, the element naming the page it draws. */
const rootTagOf = (html: string): string =>
  /<[a-z]+\b[^>]*\sdata-sovrium-page="[^"]*"[^>]*>/.exec(html)?.[0] ?? ''

/**
 * Every board drawing an app page, in canvas order, read from the page its
 * root names: neither the board's file name nor the canvas page it sits on
 * says which app page it draws once boards are grouped by section.
 */
export async function boardsOfPage(
  bundleDir: string,
  page: string
): Promise<readonly DrawnBoard[]> {
  const index = await readCanvas(bundleDir)
  const boards = await Promise.all(
    index.order.map(async (file) => {
      const html = await readFile(join(canvasDirOf(bundleDir), file), 'utf-8')
      const root = rootTagOf(html)
      const entry = index.boards[file] as CanvasBoardEntry
      return {
        file,
        entry,
        html,
        page: /data-sovrium-page="([^"]*)"/.exec(root)?.[1],
        state: /data-sovrium-state="([^"]*)"/.exec(root)?.[1],
      }
    })
  )
  return boards
    .filter((board) => board.page === page)
    .map(({ file, entry, html, state }) => ({ file, entry, html, state }))
}

/** The one default board of a page: the board its root names it on, with no state. */
export async function defaultBoardOf(bundleDir: string, page: string): Promise<DrawnBoard> {
  const boards = (await boardsOfPage(bundleDir, page)).filter((board) => board.state === undefined)
  expect(boards.length, `${page} has no default board`).toBeGreaterThan(0)
  return boards[0] as DrawnBoard
}

/** The board of a page drawn at one state (`tab=history`, `theme=dark`), asserting there is one. */
export async function stateBoardOf(
  bundleDir: string,
  page: string,
  state: string
): Promise<DrawnBoard> {
  const boards = await boardsOfPage(bundleDir, page)
  const board = boards.find((candidate) => candidate.state === state)
  expect(
    board,
    `${page} has no board at ${state}; its boards: ${boards.map((b) => b.state ?? 'default').join(', ')}`
  ).toBeDefined()
  return board as DrawnBoard
}

/**
 * The text a drawing shows, outside its tags and its own script: what a
 * designer reads on the board, whitespace collapsed.
 */
export const shownText = (html: string): string =>
  html
    .replaceAll(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replaceAll(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replaceAll(/<[^>]+>/g, ' ')
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&#39;', "'")
    .replaceAll('&quot;', '"')
    .replaceAll(/\s+/g, ' ')
    .trim()
