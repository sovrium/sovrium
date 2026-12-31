/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { chmod, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { test, expect, type Locator, type Page } from '@playwright/test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  pageDesignTreeSchema,
  type PageDesignTreeNode,
} from '@/domain/models/api/admin/design-system/page-design-tree'
import { captureCliCommand, startCliWithConfigFile } from '@/specs/fixtures/cli'
import { installDesignComponentHost, playBoard } from './_design-component-host'
import {
  digestsOf,
  expectPageReport,
  exportBundle,
  readJson,
  reportPage,
  scratch,
  writeConfig,
} from './_design-system-pages'
import {
  HARBOUR_CONSOLE,
  HARBOUR_NOW,
  HARBOUR_SEED,
  SEEDED_VESSELS,
  boardsOfPage,
  canvasDirOf,
  defaultBoardOf,
  readCanvas,
  shownText,
  writeSeedFolder,
} from './_design-system-pages-console'

/**
 * E2E Tests for the page export's robustness to what a seed folder or a
 * config text holds
 *
 * Source: docs/user-stories/as-developer/cli/design-system-pages-export-robustness.md
 *
 * A seeded table is drawn and played from at most its first 300 rows, named
 * in a `Note:` line when cut; a text holding `{{` is drawn on a Claude Design
 * board as written, never read by the canvas as a template hole. A routed
 * page is drawn at an address the seed or its content folder actually has,
 * and the Prototype board plays what the app does: links in any language,
 * sign-in, tabs, menus, selects, success pages, automation buttons, record
 * views and their edit forms, and formatted grid cells.
 *
 * It stays on the spawned mode every `specs/cli` file uses: each test runs the CLI
 * against temp files, with no session and no network. The record-text criterion also
 * seeds and starts the app from the same files, because what it compares the boards
 * with is the page the app serves.
 */

/** How many rows of a seeded table the export draws and plays. */
const ROW_CAP = 300

/** `Coaster 001`, `Coaster 002`, …: vessels whose names sort and search one by one. */
const coaster = (index: number): string => `Coaster ${String(index).padStart(3, '0')}`

/**
 * A `vessels.yaml` of `count` coasters, in order, optionally after `first`
 * (a name written as the seed file writes it, escape included).
 */
const vesselsSeed = (count: number, first?: string): string =>
  [
    'records:',
    ...(first === undefined ? [] : ['  - key: first', '    fields:', `      name: '${first}'`]),
    ...Array.from({ length: count }, (_, at) =>
      [
        `  - key: v${String(at + 1).padStart(3, '0')}`,
        '    fields:',
        `      name: ${coaster(at + 1)}`,
        `      call_sign: CST-${String(at + 1).padStart(3, '0')}`,
        '      status: Moored',
      ].join('\n')
    ),
    '',
  ].join('\n')

/**
 * The harbour seed folder with its vessels replaced: its accounts and its
 * account and system lists, without the incidents, which link to vessels of
 * the original folder.
 */
const seedWithVessels = (vessels: string): Readonly<Record<string, string>> => ({
  ...Object.fromEntries(
    Object.entries(HARBOUR_SEED).filter(
      ([path]) => path !== 'vessels.yaml' && path !== 'incidents.yaml'
    )
  ),
  'vessels.yaml': vessels,
})

/** A vessel name holding what the canvas reads as a template hole, and its escaped seed form. */
const HOLED_VESSEL = 'Acme {{beta}}'
const HOLED_VESSEL_SEEDED = '\\Acme {{beta}}'

/** A config text holding the same, drawn on the fleet page. */
const HOLED_TEXT = 'Release channel {{beta}}: tide tables in test'

/** The harbour console with a fleet text holding `{{`. */
const HOLED_CONSOLE = {
  ...HARBOUR_CONSOLE,
  pages: HARBOUR_CONSOLE.pages.map((page) =>
    page.name === 'fleet'
      ? {
          ...page,
          components: [
            ...page.components,
            { type: 'text', key: 'release-channel', element: 'p', content: HOLED_TEXT },
          ],
        }
      : page
  ),
}

/** The berth the guarded seed folder adds, which only the harbour master may read. */
const SEEDED_BERTH = 'North quay berth 4'

/**
 * The harbour console with its rules tightened: only the harbour master may
 * register or change a vessel, a skipper reads only the vessels he skippers
 * and never their call signs, and the berth list is the harbour master's
 * alone. Played as a skipper, the Prototype board should draw and refuse what
 * the app draws and refuses for him.
 */
const GUARDED_CONSOLE = {
  ...HARBOUR_CONSOLE,
  tables: HARBOUR_CONSOLE.tables.map((table) =>
    table.name === 'vessels'
      ? {
          ...table,
          permissions: {
            read: 'authenticated',
            create: ['admin'],
            update: ['admin'],
            delete: ['admin'],
            fields: [{ field: 'call_sign', read: ['admin'] }],
          },
          rowLevelPermissions: {
            read: { when: { field: 'skipper', operator: 'eq', value: '$currentUser.id' } },
          },
        }
      : table.name === 'berths'
        ? { ...table, permissions: { read: ['admin'], create: ['admin'] } }
        : table
  ),
}

/** The harbour seed folder plus one berth. */
const GUARDED_SEED: Readonly<Record<string, string>> = {
  ...HARBOUR_SEED,
  'berths.yaml': `records:
  - key: north4
    fields:
      name: ${SEEDED_BERTH}
      quay: North
`,
}

/** The incidents the roster seed holds, in file order: two Kestrel Dawn's, then Marlow's. */
const ROSTER_INCIDENTS = [
  'Fender torn on the north quay',
  'Engine cut out off the breakwater',
  'Bilge alarm off the south mole',
] as const

/**
 * The guarded console with a roster page whose grids carry no filter of their
 * own: every vessel (name, call sign, status) and every incident with the
 * vessel it names. Incidents are readable by any signed-in account, so only
 * the vessels' row rule and the call sign's field rule narrow what a skipper
 * is drawn.
 */
const ROSTER_CONSOLE = {
  ...GUARDED_CONSOLE,
  tables: GUARDED_CONSOLE.tables.map((table) =>
    table.name === 'incidents' ? { ...table, permissions: { read: 'authenticated' } } : table
  ),
  pages: [
    ...GUARDED_CONSOLE.pages,
    {
      name: 'roster',
      path: '/roster',
      meta: { title: 'Roster' },
      access: { require: 'authenticated', redirectTo: '/login' },
      components: [
        {
          type: 'table',
          key: 'every-vessel',
          dataSource: { table: 'vessels' },
          columns: [{ field: 'name' }, { field: 'call_sign' }, { field: 'status' }],
        },
        {
          type: 'table',
          key: 'every-incident',
          dataSource: { table: 'incidents' },
          columns: [{ field: 'title' }, { field: 'vessel' }],
        },
      ],
    },
  ],
}

/** The guarded seed folder with a third incident, on Marlow Tug Seven. */
const ROSTER_SEED: Readonly<Record<string, string>> = {
  ...GUARDED_SEED,
  'incidents.yaml': `records:
  - key: fender
    fields:
      title: ${ROSTER_INCIDENTS[0]}
      vessel: '@vessels.kestrel'
  - key: engine
    fields:
      title: ${ROSTER_INCIDENTS[1]}
      vessel: '@vessels.kestrel'
  - key: bilge
    fields:
      title: ${ROSTER_INCIDENTS[2]}
      vessel: '@vessels.marlow'
`,
}

/** A note the vessel page shows the harbour master alone. */
const MASTER_NOTE = 'Dues ledger: three berths overdue this month'

/** The roster console whose vessel page also holds {@link MASTER_NOTE}, for admins only. */
const NOTED_ROSTER_CONSOLE = {
  ...ROSTER_CONSOLE,
  pages: ROSTER_CONSOLE.pages.map((page) =>
    page.name === 'vessel'
      ? {
          ...page,
          components: [
            ...page.components,
            {
              type: 'text',
              key: 'master-note',
              element: 'p',
              content: MASTER_NOTE,
              visibility: { roles: ['admin'] },
            },
          ],
        }
      : page
  ),
}

/**
 * A copy of a Prototype board, beside it, with one of its Tweaks set: a board
 * is played as the default of each prop it declares, so the copy changes only
 * that prop's default.
 */
const boardTweaked = async (board: string, prop: string, value: string): Promise<string> => {
  const html = await readFile(board, 'utf-8')
  const props = JSON.parse(/data-props='([^']*)'/.exec(html)?.[1] ?? '{}') as Record<
    string,
    { readonly options?: readonly string[] }
  >
  expect(props[prop]?.options, `the board's ${prop} cannot be ${value}`).toContain(value)
  const copy = join(dirname(board), `As${value.charAt(0).toUpperCase()}${value.slice(1)}.dc.html`)
  await writeFile(
    copy,
    html.replace(
      /data-props='([^']*)'/,
      (_match, json: string) =>
        `data-props='${JSON.stringify({ ...JSON.parse(json), [prop]: { ...props[prop], default: value } })}'`
    ),
    'utf-8'
  )
  return copy
}

/** A copy of a Prototype board, beside it, played as `role`, its `role` Tweak. */
const boardPlayedAs = (board: string, role: string): Promise<string> =>
  boardTweaked(board, 'role', role)

/**
 * The listed harbour console: a listing page whose form lists a vessel by
 * its name, beside the register page whose form registers one by its name, so
 * two views of the Prototype board draw a control for the same field.
 */
const LISTING_CONSOLE = {
  ...HARBOUR_CONSOLE,
  forms: [
    ...HARBOUR_CONSOLE.forms,
    {
      id: 4,
      name: 'list-vessel',
      title: 'List a vessel',
      access: { require: 'authenticated' },
      submitTo: { table: 'vessels' },
      onSuccess: { type: 'message', message: 'Vessel listed' },
      fields: [{ kind: 'table-field', column: 'name', required: true, label: 'Listing' }],
    },
  ],
  pages: [
    ...HARBOUR_CONSOLE.pages,
    {
      name: 'listing',
      path: '/listing',
      meta: { title: 'List a vessel' },
      access: { require: 'authenticated', redirectTo: '/login' },
      components: [{ type: 'form', key: 'listing-form', formRef: 'list-vessel' }],
    },
  ],
}

/** The Prototype board of a stateful export. */
const prototypeBoardOf = async (bundleDir: string): Promise<string> => {
  const board = (await readCanvas(bundleDir)).order.find((file) =>
    file.endsWith('/Prototype.dc.html')
  )
  expect(board, 'the canvas has no Prototype board').toBeDefined()
  return join(canvasDirOf(bundleDir), board as string)
}

const outputOf = (result: { readonly stdout: string; readonly stderr: string }): string =>
  `${result.stdout}\n${result.stderr}`

/** The `Note:` lines of an export's output that name a table. */
const notesNaming = (output: string, table: string): readonly string[] =>
  output
    .split('\n')
    .filter((line) => line.includes('Note:') && new RegExp(`\\b${table}\\b`).test(line))

/** Every node of a design tree, depth first. */
const flatten = (nodes: readonly PageDesignTreeNode[]): readonly PageDesignTreeNode[] =>
  nodes.flatMap((node) => [node, ...flatten(node.children)])

/** The path id of the node keyed `key` on a page. */
const nodeIdOf = async (bundleDir: string, page: string, key: string): Promise<string> => {
  const tree = decodeOrThrow(pageDesignTreeSchema)(
    await readJson(join(bundleDir, 'pages', `${page}.tree.json`))
  )
  const node = flatten(tree.nodes).find((candidate) => candidate.key === key)
  expect(node, `the design tree of ${page} holds no node keyed ${key}`).toBeDefined()
  return (node as PageDesignTreeNode).id
}

/** The body rows a drawing draws in the table stamped `id`. */
const drawnRowsOf = (drawing: string, id: string): readonly string[] => {
  const at = drawing.indexOf(`data-sovrium-id="${id}"`)
  expect(at, `no table is stamped ${id}`).toBeGreaterThan(-1)
  const table = drawing.slice(at, drawing.indexOf('</table>', at))
  const body = table.slice(table.indexOf('<tbody'))
  return body.split(/<tr\b/).slice(1)
}

/** The fleet grid's body rows on a played board, after a search. */
const searchFleet = async (page: Page, text: string) => {
  await page.getByPlaceholder('Search vessels').fill(text)
  return page.getByRole('table').first().locator('tbody tr')
}

/**
 * A harbour notice board whose notice page is routed by each post's slug,
 * linked from the notices list, beside a community page whose filter keeps
 * none of the seeded posts.
 */
const NOTICE_CONSOLE = {
  name: 'harbour-notices',
  tables: [
    {
      id: 1,
      name: 'posts',
      permissions: { read: 'all' },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'slug', type: 'single-line-text' },
        { id: 3, name: 'kind', type: 'single-line-text' },
      ],
    },
  ],
  pages: [
    {
      name: 'notices',
      path: '/notices',
      components: [
        {
          type: 'link',
          props: { href: '/posts/tide-warning' },
          children: [{ type: 'text', element: 'span', content: 'Read the tide warning' }],
        },
      ],
    },
    {
      name: 'post',
      path: '/posts/:slug',
      collection: { table: 'posts', slugField: 'slug' },
      components: [{ type: 'text', element: 'h1', content: '$record.title' }],
    },
    {
      name: 'community',
      path: '/community/:slug',
      collection: {
        table: 'posts',
        slugField: 'slug',
        filter: [{ field: 'kind', operator: 'eq', value: 'community' }],
      },
      components: [{ type: 'text', element: 'h1', content: '$record.title' }],
    },
  ],
}

/** Two harbour notices, none of them a community post. */
const NOTICE_SEED: Readonly<Record<string, string>> = {
  'posts.yaml': `records:
  - key: tide
    fields:
      title: Tide warning
      slug: tide-warning
      kind: notice
  - key: berth
    fields:
      title: Berth closures
      slug: berth-closures
      kind: notice
`,
}

/**
 * A harbour handbook drawn from a content folder, one page per file named by
 * its file name, beside a drafts page whose folder holds no file yet.
 */
const HANDBOOK_CONSOLE = {
  name: 'harbour-handbook',
  pages: [
    {
      name: 'chapter',
      path: '/handbook/:slug',
      contentDir: { directory: 'content/handbook', slugFrom: 'filename', include: '*.md' },
      components: [],
    },
    {
      name: 'draft',
      path: '/drafts/:slug',
      contentDir: { directory: 'content/drafts', slugFrom: 'filename', include: '*.md' },
      components: [],
    },
  ],
}

/** The handbook's chapters, as files; `berth-rules` comes first in the folder's order. */
const HANDBOOK_FILES: Readonly<Record<string, string>> = {
  'content/handbook/tide-tables.md':
    '---\ntitle: Tide tables\n---\n# Tide tables\n\nHigh water falls at noon on the north quay.\n',
  'content/handbook/berth-rules.md':
    '---\ntitle: Berth rules\n---\n# Berth rules\n\nEvery vessel moors bow first.\n',
}

/** The two languages a bilingual harbour site is written in, with its copy. */
const HARBOUR_LANGUAGES = {
  default: 'en',
  supported: [
    { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
    { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
  ],
  translations: {
    en: {
      hello: 'Welcome aboard',
      'about.title': 'About the harbour',
      'done.title': 'Done',
      'done.message': 'You are on the list.',
    },
    fr: {
      hello: 'Bienvenue à bord',
      'about.title': 'À propos du port',
      'done.title': 'Fait',
      'done.message': 'Vous êtes inscrit.',
    },
  },
}

/**
 * A bilingual harbour site whose home page holds what a viewer plays on a
 * site: an offers menu, two tabs, a mailing-list form with a required select,
 * two buttons starting an automation, and links written with the language
 * segment the router serves.
 */
const PLAY_SITE = {
  name: 'harbour-site',
  languages: HARBOUR_LANGUAGES,
  tables: [
    {
      id: 1,
      name: 'signups',
      permissions: { create: 'all', read: 'all' },
      fields: [
        { id: 1, name: 'email', type: 'email' },
        {
          id: 2,
          name: 'interest',
          type: 'single-select',
          options: [
            { value: 'moorings', label: 'Moorings' },
            { value: 'sailing', label: 'Sailing school' },
          ],
        },
      ],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'signup',
      title: 'Join the mailing list',
      access: { require: 'all' },
      submitTo: { table: 'signups' },
      onSuccess: { type: 'message', message: 'Thanks for joining' },
      fields: [
        { kind: 'table-field', column: 'email', required: true, label: 'Email' },
        { kind: 'table-field', column: 'interest', required: true, label: 'Interest' },
      ],
    },
  ],
  automations: [
    {
      name: 'ping-harbour-office',
      enabled: true,
      trigger: { type: 'manual' },
      actions: [
        { name: 'noop', type: 'record', operator: 'list', props: { table: 'signups', limit: 1 } },
      ],
    },
  ],
  pages: [
    {
      name: 'home',
      path: '/',
      components: [
        {
          type: 'navigation-menu',
          navItems: [
            {
              label: 'Offers',
              children: [{ label: 'About', description: 'Who runs the harbour', href: '/about' }],
            },
          ],
        },
        { type: 'text', element: 'h1', content: '$t:hello' },
        {
          type: 'tabs',
          defaultTab: 'moorings',
          panels: [
            { id: 'moorings', label: 'Moorings' },
            { id: 'school', label: 'Sailing school' },
          ],
          children: [
            { type: 'text', element: 'p', content: 'Forty berths on the north quay' },
            { type: 'text', element: 'p', content: 'Lessons every Saturday morning' },
          ],
        },
        { type: 'form', formRef: 'signup' },
        {
          type: 'button',
          content: 'Ping the office',
          action: {
            type: 'automation',
            name: 'ping-harbour-office',
            pendingLabel: 'Pinging the office',
            onSuccess: { toast: { message: 'The office was pinged' } },
          },
        },
        {
          type: 'button',
          content: 'Ping and read about us',
          action: {
            type: 'automation',
            name: 'ping-harbour-office',
            onSuccess: { navigate: '/about' },
          },
        },
        {
          type: 'link',
          props: { href: '/en/about' },
          children: [{ type: 'text', element: 'span', content: 'About, in English' }],
        },
        {
          type: 'link',
          props: { href: '/fr/about' },
          children: [{ type: 'text', element: 'span', content: 'À propos, en français' }],
        },
      ],
    },
    {
      name: 'about',
      path: '/about',
      components: [{ type: 'text', element: 'h1', content: '$t:about.title' }],
    },
    {
      name: 'signups',
      path: '/signups',
      components: [
        {
          type: 'table',
          dataSource: { table: 'signups' },
          columns: [{ field: 'email' }, { field: 'interest' }],
        },
      ],
    },
  ],
}

/** The bilingual site with a newsletter form whose success page is written in translation keys. */
const NEWSLETTER_SITE = {
  name: 'harbour-newsletter',
  languages: HARBOUR_LANGUAGES,
  tables: [
    {
      id: 1,
      name: 'subscribers',
      permissions: { create: 'all', read: 'all' },
      fields: [{ id: 1, name: 'email', type: 'email' }],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'newsletter',
      title: 'Harbour newsletter',
      access: { require: 'all' },
      submitTo: { table: 'subscribers' },
      onSuccess: { type: 'successPage', title: '$t:done.title', message: '$t:done.message' },
      fields: [{ kind: 'table-field', column: 'email', required: true, label: 'Email' }],
    },
  ],
  pages: [
    { name: 'home', path: '/', components: [{ type: 'form', formRef: 'newsletter' }] },
    {
      name: 'about',
      path: '/about',
      components: [{ type: 'text', element: 'h1', content: '$t:about.title' }],
    },
  ],
}

/** The password typed into the board's sign-in form, which the board must not keep. */
const TYPED_PASSWORD = 'tide-pass-2026'

/**
 * A harbour desk whose sign-in form lands each role on its own page through a
 * role-landing page the export skips, since it only redirects.
 */
const SIGN_IN_DESK = {
  name: 'harbour-sign-in',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    allowSignUp: true,
    landingPath: '/arrive',
    roles: [
      { name: 'admin', defaultLanding: '/desk' },
      { name: 'member', defaultLanding: '/welcome' },
    ],
  },
  tables: [
    {
      id: 1,
      name: 'notes',
      permissions: { read: 'all', create: 'all' },
      fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
    },
  ],
  pages: [
    {
      name: 'login',
      path: '/login',
      components: [
        {
          type: 'form',
          action: {
            type: 'auth',
            method: 'login',
            strategy: 'email',
            submitLabel: 'Sign in',
            fields: [
              { name: 'email', label: 'Email' },
              { name: 'password', label: 'Password' },
            ],
            onSuccess: { type: 'role-landing' },
          },
        },
      ],
    },
    {
      name: 'arrive',
      path: '/arrive',
      access: { require: 'authenticated', redirectTo: '/login' },
      components: [],
    },
    {
      name: 'desk',
      path: '/desk',
      access: { require: 'authenticated' },
      components: [{ type: 'text', element: 'h1', content: 'Harbour master desk' }],
    },
    {
      name: 'welcome',
      path: '/welcome',
      access: { require: 'authenticated' },
      components: [{ type: 'text', element: 'h1', content: 'Welcome, crew member' }],
    },
  ],
}

/**
 * A task board: a grid of tasks with a create form, and a record page that
 * reads a date, a checkbox and a note shown only when filled, switches on a
 * `tab` query, links to its own history tab and edits the task in place.
 */
const TASK_DESK = {
  name: 'harbour-tasks',
  tables: [
    {
      id: 1,
      name: 'tasks',
      permissions: { read: 'all', create: 'all', update: 'all' },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text', required: true },
        {
          id: 2,
          name: 'status',
          type: 'single-select',
          options: ['todo', 'done'],
          default: 'todo',
        },
        { id: 3, name: 'urgent', type: 'checkbox' },
        { id: 4, name: 'due_at', type: 'datetime' },
        { id: 5, name: 'note', type: 'long-text' },
      ],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'new-task',
      title: 'New task',
      access: { require: 'all' },
      submitTo: { table: 'tasks' },
      onSuccess: { type: 'redirect', url: '/tasks' },
      fields: [{ kind: 'table-field', column: 'title', required: true, label: 'Title' }],
    },
  ],
  pages: [
    {
      name: 'tasks',
      path: '/tasks',
      components: [
        {
          type: 'table',
          dataSource: { table: 'tasks' },
          columns: [
            { field: 'title' },
            { field: 'due_at', label: 'Due', format: 'short-date' },
            { field: 'status' },
          ],
          onRowClick: { type: 'navigate', path: '/tasks/$record.id' },
        },
        { type: 'form', formRef: 'new-task' },
      ],
    },
    {
      name: 'task',
      path: '/tasks/:id',
      query: { tab: { default: 'details', enum: ['details', 'history'] } },
      dataSource: { table: 'tasks', mode: 'single', param: 'id' },
      components: [
        { type: 'text', element: 'h1', content: '$record.title' },
        { type: 'text', element: 'p', content: 'Due $record.due_at.' },
        { type: 'text', element: 'p', content: 'Urgent: $record.urgent.' },
        {
          type: 'text',
          element: 'p',
          content: 'Note: $record.note',
          visibility: { record: { field: 'note', isNotEmpty: true } },
        },
        {
          type: 'text',
          element: 'p',
          content: 'Checklist for this task',
          visibility: { query: { name: 'tab', eq: 'details' } },
        },
        {
          type: 'text',
          element: 'p',
          content: 'Changes made to this task',
          visibility: { query: { name: 'tab', eq: 'history' } },
        },
        {
          type: 'link',
          props: { href: '/tasks/$param.id?tab=history' },
          children: [{ type: 'text', element: 'span', content: 'History tab' }],
        },
        {
          type: 'form',
          dataSource: { table: 'tasks' },
          action: {
            type: 'crud',
            operation: 'update',
            table: 'tasks',
            submitLabel: 'Save',
            onSuccess: { type: 'navigate', navigate: '/tasks' },
          },
          fields: [{ field: 'status' }, { field: 'note' }],
        },
      ],
    },
  ],
}

/** Two tasks: one urgent, due in two days and without a note; one done yesterday, with a note. */
const TASK_SEED: Readonly<Record<string, string>> = {
  'tasks.yaml': `records:
  - key: spec
    fields:
      title: Write spec
      status: todo
      urgent: true
      due_at: '{{today+2d 09:00}}'
  - key: ship
    fields:
      title: Ship it
      status: done
      urgent: false
      due_at: '{{today-1d 17:00}}'
      note: Shipped
`,
}

/**
 * A harbour ledger: each vessel's weekly berth rate (a formula printed as
 * money), the total of its charges (a rollup of a euro field, so it inherits
 * the euro), its turnaround (a duration read as hours, minutes and seconds),
 * and when its record was created and last changed.
 */
const HARBOUR_LEDGER = {
  name: 'harbour-ledger',
  tables: [
    {
      id: 1,
      name: 'vessels',
      permissions: { read: 'all' },
      fields: [
        { id: 1, name: 'name', type: 'single-line-text', required: true },
        { id: 2, name: 'berth_rate', type: 'currency', currency: 'EUR' },
        {
          id: 3,
          name: 'weekly_rate',
          type: 'formula',
          formula: 'berth_rate * 7',
          resultType: 'number',
          format: 'currency',
        },
        {
          id: 4,
          name: 'charges',
          type: 'relationship',
          relatedTable: 'charges',
          relationType: 'one-to-many',
          foreignKey: 'vessel',
        },
        {
          id: 5,
          name: 'charges_total',
          type: 'rollup',
          relationshipField: 'charges',
          relatedField: 'amount',
          aggregation: 'SUM',
        },
        { id: 6, name: 'turnaround', type: 'duration', displayFormat: 'h:mm:ss' },
      ],
    },
    {
      id: 2,
      name: 'charges',
      permissions: { read: 'all' },
      fields: [
        { id: 1, name: 'label', type: 'single-line-text', required: true },
        { id: 2, name: 'amount', type: 'currency', currency: 'EUR' },
        {
          id: 3,
          name: 'vessel',
          type: 'relationship',
          relatedTable: 'vessels',
          relationType: 'many-to-one',
        },
      ],
    },
  ],
  pages: [
    {
      name: 'vessels',
      path: '/vessels',
      components: [
        {
          type: 'table',
          dataSource: { table: 'vessels' },
          columns: [{ field: 'name' }],
          onRowClick: { type: 'navigate', path: '/vessels/$record.id' },
        },
      ],
    },
    {
      name: 'vessel',
      path: '/vessels/:id',
      dataSource: { table: 'vessels', mode: 'single', param: 'id' },
      components: [
        { type: 'text', element: 'h1', content: '$record.name' },
        { type: 'text', element: 'p', content: 'Weekly rate $record.weekly_rate.' },
        { type: 'text', element: 'p', content: 'Charges $record.charges_total.' },
        { type: 'text', element: 'p', content: 'Turnaround $record.turnaround.' },
        { type: 'text', element: 'p', content: 'Registered $record.createdAt.' },
        { type: 'text', element: 'p', content: 'Updated $record.updatedAt.' },
      ],
    },
  ],
}

/**
 * Aurora, berthed at 120.50 EUR a day, with two charges and a turnaround of
 * 5,430 seconds. The export computes no formula and no rollup, so the record
 * carries the values the app computes for it (843.5 = 120.5 x 7, 1,250.25 =
 * 980.25 + 270); `sovrium seed` computes its own and arrives at the same.
 */
const HARBOUR_LEDGER_SEED: Readonly<Record<string, string>> = {
  'vessels.yaml': `records:
  - key: aurora
    fields:
      name: Aurora
      berth_rate: 120.5
      weekly_rate: 843.5
      charges_total: 1250.25
      turnaround: 5430
`,
  'charges.yaml': `records:
  - key: pilotage
    fields:
      label: Pilotage
      amount: 980.25
      vessel: '@vessels.aurora'
  - key: mooring
    fields:
      label: Mooring
      amount: 270
      vessel: '@vessels.aurora'
`,
}

/** The lines of the vessel page compared between the served page and the boards. */
const LEDGER_LINES = ['Weekly rate', 'Charges', 'Turnaround', 'Registered', 'Updated'] as const

/** One line of a vessel view, by its leading words. */
const ledgerLine = (scope: Page | Locator, prefix: string): Locator =>
  scope.getByText(new RegExp(`^${prefix} `)).first()

/**
 * A timestamp line with its figures, its month and its half-day blanked: two
 * instants written the same way have the same shape.
 */
const timestampShape = (line: string): string =>
  line
    .replaceAll(/\d/g, '9')
    .replace(/\b[A-Z][a-z]{2}\b/, 'Mon')
    .replace(/\b[AP]M\b/, 'XM')

/**
 * Seed the ledger and start the app on it with the development clock on
 * `HARBOUR_NOW` — the instant the export draws at — and read the vessel
 * page's lines as the app serves them.
 */
async function servedLedgerLines(
  page: Page,
  dir: string
): Promise<Readonly<Record<(typeof LEDGER_LINES)[number], string>>> {
  const configPath = await writeConfig(dir, HARBOUR_LEDGER)
  const seedDir = await writeSeedFolder(dir, HARBOUR_LEDGER_SEED, 'served-seed')
  const dataDir = join(dir, 'served-data')
  await mkdir(dataDir, { recursive: true })
  const env = { SOVRIUM_DATA_DIR: dataDir, SOVRIUM_DEV_CLOCK: HARBOUR_NOW }
  const seeded = await captureCliCommand('seed', [configPath, '--dir', seedDir], {
    env,
    timeout: 90_000,
  })
  expect(seeded.exitCode, outputOf(seeded)).toBe(0)
  const server = await startCliWithConfigFile(configPath, { port: 0, dataDir, env })
  try {
    await page.goto(`${server.url}/vessels/1`)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Aurora')
    const entries = await Promise.all(
      LEDGER_LINES.map(
        async (prefix) =>
          [prefix, (await ledgerLine(page, prefix).textContent())?.trim() ?? ''] as const
      )
    )
    return Object.fromEntries(entries) as Record<(typeof LEDGER_LINES)[number], string>
  } finally {
    await server.cleanup()
  }
}

/** A stateful export of a config and its optional seed folder, asserting it succeeded. */
const exportPrototype = async (
  dir: string,
  config: unknown,
  seed?: Readonly<Record<string, string>>
): Promise<{ readonly bundleDir: string; readonly output: string; readonly board: string }> => {
  const configPath = await writeConfig(dir, config)
  const seedArgs = seed === undefined ? [] : ['--seed', await writeSeedFolder(dir, seed)]
  const { bundleDir, result } = await exportBundle(configPath, dir, {
    pages: true,
    extra: [...seedArgs, '--now', HARBOUR_NOW, '--prototype=app'],
  })
  expect(result.exitCode, outputOf(result)).toBe(0)
  await installDesignComponentHost(canvasDirOf(bundleDir))
  return { bundleDir, output: outputOf(result), board: await prototypeBoardOf(bundleDir) }
}

/** A view of a played Prototype board. */
const viewOn = (page: Page, name: string) => page.locator(`[data-dc-view="${name}"]`)

/** Open a view of a played Prototype board from the board's Pages bar. */
const openView = async (page: Page, name: string) => {
  await page
    .getByRole('navigation', { name: 'Pages' })
    .getByRole('link', { name, exact: true })
    .click()
  await expect(viewOn(page, name)).not.toHaveAttribute('hidden')
}

/** Open a task's view from the tasks grid of a played task board. */
const openTask = async (page: Page, title: string) => {
  await openView(page, 'tasks')
  await viewOn(page, 'tasks').locator('tbody tr', { hasText: title }).first().click()
  await expect(viewOn(page, 'task')).not.toHaveAttribute('hidden')
}

/** Choose an option of a drawn select, whichever operable control draws it. */
const chooseOption = async (control: Locator, option: string) => {
  if ((await control.evaluate((node) => node.tagName)) === 'SELECT') {
    await control.selectOption({ label: option })
    return
  }
  await control.click()
  await control.page().getByRole('option', { name: option }).click()
}

/** The control a form draws for a select field, native or a combobox. */
const selectControlOf = (scope: Locator, field: string): Locator =>
  scope.locator(`select[name="${field}"], [role="combobox"][data-name="${field}"]`).first()

/** A page drawing the reader's own profile: a single record filtered on its owner. */
const ACCOUNT_PAGE = {
  name: 'account',
  path: '/account',
  access: { require: 'authenticated' },
  dataSource: {
    table: 'profiles',
    mode: 'single',
    filter: [{ field: 'owner', operator: 'eq', value: '$currentUser.id' }],
  },
  components: [{ type: 'text', content: 'Hello $record.display_name' }],
}
/** An accounts app with these pages, over a profiles table every signed-in reader reads. */
const accountsApp = (pages: readonly unknown[]) => ({
  name: 'harbour-accounts',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'profiles',
      permissions: {
        read: 'authenticated',
        create: ['admin'],
        update: ['admin'],
        delete: ['admin'],
      },
      fields: [
        { id: 1, name: 'display_name', type: 'single-line-text' },
        { id: 2, name: 'owner', type: 'user' },
      ],
    },
  ],
  pages,
})

test.describe('US-CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS: the page export holds up to any seed and any text', () => {
  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-001: a seeded table of more than 300 rows is drawn and played from its first 300 rows, the output names the table and the cap in a Note line, two exports stay byte-identical, and a table under the cap is drawn whole and named nowhere',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      test.setTimeout(300_000)
      // GIVEN: The harbour console with a demo seed folder of 350 coasters,
      // and a second folder of 50
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, HARBOUR_CONSOLE)
        const large = await writeSeedFolder(dir, seedWithVessels(vesselsSeed(350)), 'large-seed')
        const small = await writeSeedFolder(dir, seedWithVessels(vesselsSeed(50)), 'small-seed')

        // WHEN: The large folder is exported twice as a stateful prototype,
        // and the small one once
        const exportOf = (seed: string, name: string) =>
          exportBundle(configPath, dir, {
            pages: true,
            extra: ['--seed', seed, '--now', HARBOUR_NOW, '--prototype=app'],
            name,
          })
        const [first, again, under] = await Promise.all([
          exportOf(large, 'large'),
          exportOf(large, 'large-again'),
          exportOf(small, 'small'),
        ])
        for (const run of [first, again, under])
          expect(run.result.exitCode, outputOf(run.result)).toBe(0)
        const gridId = await nodeIdOf(first.bundleDir, 'fleet', 'all-vessels')

        await test.step('the fleet grid draws the first 300 coasters, on its page and on its board', async () => {
          // THEN: The fleet grid draws the first 300 coasters, on its page and on its board
          const drawings = [
            await readFile(join(first.bundleDir, 'pages', 'fleet.page.html'), 'utf-8'),
            (await defaultBoardOf(first.bundleDir, 'fleet')).html,
          ]
          for (const drawing of drawings) {
            expect(drawnRowsOf(drawing, gridId)).toHaveLength(ROW_CAP)
            const shown = shownText(drawing)
            expect(shown).toContain(coaster(1))
            expect(shown).toContain(coaster(ROW_CAP))
            expect(shown).not.toContain(coaster(ROW_CAP + 1))
            expect(shown).not.toContain(coaster(350))
          }
        })

        await test.step('the output names the table it cut and the cap', async () => {
          // THEN: The output names the table it cut and the cap
          const notes = notesNaming(outputOf(first.result), 'vessels')
          expect(notes, `no Note line names vessels:\n${outputOf(first.result)}`).toHaveLength(1)
          expect(notes[0]).toContain(String(ROW_CAP))
          expect(notes[0]).toContain('350')
        })

        await test.step('two exports of the large folder are byte-identical', async () => {
          // THEN: Two exports of the large folder are byte-identical
          expect(await digestsOf(again.bundleDir)).toEqual(await digestsOf(first.bundleDir))
        })

        await test.step('the Prototype board plays over the same 300 rows', async () => {
          // THEN: The Prototype board plays over the same 300 rows
          const canvas = canvasDirOf(first.bundleDir)
          const index = await readCanvas(first.bundleDir)
          const board = index.order.find((file) => file.endsWith('/Prototype.dc.html'))
          expect(board, 'the canvas has no Prototype board').toBeDefined()
          await installDesignComponentHost(canvas)
          await playBoard(page, join(canvas, board as string))
          await page.getByRole('link', { name: 'Fleet' }).first().click()
          // The last drawn coaster is in the store; the first one past the cap is not
          await expect(await searchFleet(page, coaster(ROW_CAP))).toHaveCount(1)
          await expect(await searchFleet(page, coaster(ROW_CAP + 1))).toHaveCount(0)
        })

        await test.step('a table under the cap is drawn whole and named nowhere', async () => {
          // THEN: A table under the cap is drawn whole and named nowhere
          const drawing = await readFile(join(under.bundleDir, 'pages', 'fleet.page.html'), 'utf-8')
          expect(drawnRowsOf(drawing, gridId)).toHaveLength(50)
          expect(notesNaming(outputOf(under.result), 'vessels')).toEqual([])
        })
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-002: a seeded or config text holding {{ is drawn on the board exactly as written, never read by the canvas as a template hole, and the canvas imported back reports no change',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      test.setTimeout(240_000)
      // GIVEN: The harbour console whose fleet page says which release
      // channel it is on in a text holding {{, and a seed folder registering
      // a vessel named Acme {{beta}}, written with the seed file's escape
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, HOLED_CONSOLE)
        const seed = await writeSeedFolder(
          dir,
          seedWithVessels(vesselsSeed(2, HOLED_VESSEL_SEEDED))
        )

        // WHEN: The pages are exported from that folder
        const { bundleDir, result } = await exportBundle(configPath, dir, {
          pages: true,
          extra: ['--seed', seed, '--now', HARBOUR_NOW],
        })
        expect(result.exitCode, outputOf(result)).toBe(0)
        const canvas = canvasDirOf(bundleDir)

        await test.step('the canvas read back reports no change on the fleet page', async () => {
          // THEN: The canvas read back reports no change on the fleet page
          const report = await expectPageReport(canvas, configPath)
          const fleet = reportPage(report, 'fleet')
          expect(fleet.changes).toEqual([])
          expect(fleet.added).toEqual([])
          expect(fleet.removed).toEqual([])
          expect(fleet.moved).toEqual([])
          expect(fleet.refused).toEqual([])
        })

        await test.step('in Play the fleet board shows both texts exactly as written', async () => {
          // THEN: In Play the fleet board shows both texts exactly as written
          await installDesignComponentHost(canvas)
          await playBoard(page, join(canvas, (await defaultBoardOf(bundleDir, 'fleet')).file))
          // The control: the board is played, its plain seeded rows drawn
          await expect(page.getByText(coaster(1)).first()).toBeVisible()
          await expect(page.getByText(HOLED_VESSEL, { exact: true }).first()).toBeVisible()
          await expect(page.getByText(HOLED_TEXT, { exact: true })).toBeVisible()
        })
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-003: an account or system list file of the seed folder that cannot be read stops the export with its refusal naming the file and saying nothing was written, while the same folder exports once it is readable',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: The harbour console and its seed folder, with its account list
      // (auth/apiKeys.yaml) and its system list (system/device.yaml)
      const { dir, cleanup } = await scratch()
      const seed = await writeSeedFolder(dir, HARBOUR_SEED)
      const apiKeys = join(seed, 'auth', 'apiKeys.yaml')
      const device = join(seed, 'system', 'device.yaml')
      try {
        const configPath = await writeConfig(dir, HARBOUR_CONSOLE)
        const exportWith = (name: string) =>
          exportBundle(configPath, dir, {
            pages: true,
            name,
            extra: ['--seed', seed, '--now', HARBOUR_NOW],
          })

        // AND: The control — the folder readable exports
        const readable = await exportWith('readable')
        expect(readable.result.exitCode, outputOf(readable.result)).toBe(0)

        for (const [file, name] of [
          [apiKeys, 'unreadable-auth'],
          [device, 'unreadable-system'],
        ] as const) {
          // WHEN: That list file can no longer be read
          await chmod(file, 0o000)
          const { bundleDir, result } = await exportWith(name)
          await chmod(file, 0o644)

          // THEN: The export stops non-zero with its refusal, naming the file...
          expect(result.exitCode, outputOf(result)).toBe(1)
          expect(result.stderr).toContain(basename(file))
          // ...and saying nothing was written, which is true: no bundle is there
          expect(result.stderr).toContain('Nothing was written.')
          expect(await stat(bundleDir).catch(() => undefined)).toBeUndefined()
        }
      } finally {
        await Promise.all([chmod(apiKeys, 0o644), chmod(device, 0o644)])
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-004: played as a role the app refuses, the Prototype board writes no creation and no update for it and draws only the rows, fields and tables the role may read, while the harbour master reads and writes all of it',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      test.setTimeout(240_000)
      // GIVEN: The harbour console where only the harbour master may register
      // or change a vessel, a skipper reads only the vessels he skippers and
      // never their call signs, and the berth list is the harbour master's
      // alone, exported from a seed folder holding one berth
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, GUARDED_CONSOLE)
        const seed = await writeSeedFolder(dir, GUARDED_SEED)

        // WHEN: It is exported as a stateful prototype, and its Prototype
        // board is played as the harbour master, then as a skipper
        const { bundleDir, result } = await exportBundle(configPath, dir, {
          pages: true,
          extra: ['--seed', seed, '--now', HARBOUR_NOW, '--prototype=app'],
        })
        expect(result.exitCode, outputOf(result)).toBe(0)
        const board = await prototypeBoardOf(bundleDir)
        await installDesignComponentHost(canvasDirOf(bundleDir))
        const toFleet = () => page.getByRole('link', { name: 'Fleet' }).first().click()
        const vesselView = page.locator('[data-dc-view="vessel"]')

        await test.step('played as the harbour master, every vessel, call sign and berth is drawn, and a registration and a stop are written', async () => {
          // THEN: Played as the harbour master, every vessel, call sign and
          // berth is drawn, and a registration and a stop are written
          await playBoard(page, board)
          await toFleet()
          for (const vessel of SEEDED_VESSELS)
            await expect(await searchFleet(page, vessel)).toHaveCount(1)
          await expect((await searchFleet(page, SEEDED_VESSELS[1])).first()).toContainText(
            'MTS-007'
          )
          await expect(page.getByText(SEEDED_BERTH)).toBeVisible()
          await page.getByRole('link', { name: 'Register a vessel' }).click()
          await page.getByLabel('Name').fill('Orbit')
          await page.getByRole('button', { name: /submit|register|save/i }).click()
          await expect(page.getByRole('heading', { level: 1 })).toHaveText('Orbit')
          await vesselView.getByRole('button', { name: 'Stop the vessel' }).click()
          await expect(vesselView.getByText(/Status\s*Stopped/)).toBeVisible()
        })

        await test.step('played as a skipper, the fleet lists only the vessel he skippers, without its call sign, and no berth', async () => {
          // THEN: Played as a skipper, the fleet lists only the vessel he
          // skippers, without its call sign, and no berth
          await playBoard(page, await boardPlayedAs(board, 'skipper'))
          await toFleet()
          // The control: the vessel Bruno skippers is listed
          const own = await searchFleet(page, SEEDED_VESSELS[1])
          await expect(own).toHaveCount(1)
          await expect(own.first()).toContainText(SEEDED_VESSELS[1])
          await expect(own.first()).not.toContainText('MTS-007')
          // A row the table's row rule hides from him is not listed
          await expect(await searchFleet(page, SEEDED_VESSELS[0])).toHaveCount(0)
          await expect(await searchFleet(page, SEEDED_VESSELS[2])).toHaveCount(0)
          // A table his role may not read draws none of its rows
          await expect(page.getByText(SEEDED_BERTH)).toHaveCount(0)
        })

        await test.step('a vessel he registers is not written, and the board never opens its view', async () => {
          // THEN: A vessel he registers is not written, and the board never
          // opens its view
          await searchFleet(page, '')
          await page.getByRole('link', { name: 'Register a vessel' }).click()
          const register = page.locator('[data-dc-view="register"]')
          await expect(register).not.toHaveAttribute('hidden')
          // Either the form is not offered him, as the app offers an embedded
          // form only to a reader the table lets create, or its submit writes
          // nothing: both leave the store without the vessel
          const name = register.getByLabel('Name')
          if (await name.isVisible()) {
            await name.fill('Orbit')
            await register.getByRole('button', { name: /submit|register|save/i }).click()
          }
          await expect(page.getByRole('heading', { level: 1, name: 'Orbit' })).toHaveCount(0)
          await toFleet()
          await expect(await searchFleet(page, 'Orbit')).toHaveCount(0)
        })

        await test.step("on his vessel's view the call sign is not drawn, and Stop the vessel changes nothing", async () => {
          // THEN: On his vessel's view the call sign is not drawn, and Stop
          // the vessel changes nothing
          await (await searchFleet(page, SEEDED_VESSELS[1])).first().click()
          // The control: his vessel's view is open, its status drawn
          await expect(page.getByRole('heading', { level: 1 })).toHaveText(SEEDED_VESSELS[1])
          await expect(vesselView.getByText(/Status\s*Moored/)).toBeVisible()
          await expect(vesselView.getByText('MTS-007')).toHaveCount(0)
          const stop = vesselView.getByRole('button', { name: 'Stop the vessel' })
          if ((await stop.count()) > 0) await stop.click()
          await expect(vesselView.getByText(/Status\s*Stopped/)).toHaveCount(0)
          await expect(vesselView.getByText(/Status\s*Moored/)).toBeVisible()
          await toFleet()
          await expect((await searchFleet(page, SEEDED_VESSELS[1])).first()).toContainText('Moored')
        })
      } finally {
        await cleanup()
      }
    }
  )

  test(
    "CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-005: two views drawing a control for the same field leave every id on the Prototype board unique, every label and reference inside its own view, and a label and a message on its own view's control",
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      test.setTimeout(240_000)
      // GIVEN: The harbour console with a listing page whose form lists a
      // vessel by its name, beside the register page whose form registers one
      // by its name
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, LISTING_CONSOLE)
        const seed = await writeSeedFolder(dir, HARBOUR_SEED)

        // WHEN: It is exported as a stateful prototype and its Prototype board is played
        const { bundleDir, result } = await exportBundle(configPath, dir, {
          pages: true,
          extra: ['--seed', seed, '--now', HARBOUR_NOW, '--prototype=app'],
        })
        expect(result.exitCode, outputOf(result)).toBe(0)
        const board = await prototypeBoardOf(bundleDir)
        await installDesignComponentHost(canvasDirOf(bundleDir))
        await playBoard(page, board)
        const listing = page.locator('[data-dc-view="listing"]')
        const register = page.locator('[data-dc-view="register"]')

        await test.step('every id on the board is unique', async () => {
          // THEN: Every id on the board is unique
          // The control: both views draw a control for the vessel's name
          await expect(listing.locator('input[name="name"]')).toHaveCount(1)
          await expect(register.locator('input[name="name"]')).toHaveCount(1)
          const duplicated = await page.evaluate(() => {
            const counts = new Map<string, number>()
            for (const node of Array.from(document.querySelectorAll('[id]')))
              counts.set(node.id, (counts.get(node.id) ?? 0) + 1)
            return [...counts].filter(([, count]) => count > 1).map(([id]) => id)
          })
          expect(duplicated).toEqual([])
        })

        await test.step('every label and reference points inside its own view', async () => {
          // THEN: Every label and reference points inside its own view
          const strays = await page.evaluate(() => {
            const references = ['for', 'aria-labelledby', 'aria-describedby', 'aria-controls']
            const found: string[] = []
            const selector = references.map((name) => `[data-dc-view] [${name}]`).join(', ')
            for (const node of Array.from(document.querySelectorAll(selector))) {
              const view = node.closest('[data-dc-view]')
              for (const name of references)
                for (const id of (node.getAttribute(name) ?? '').split(/\s+/).filter(Boolean)) {
                  const target = document.getElementById(id)
                  const targetView = target?.closest('[data-dc-view]')
                  if (target && targetView !== view)
                    found.push(`${view?.getAttribute('data-dc-view')} ${name}=${id}`)
                }
            }
            return found
          })
          expect(strays).toEqual([])
        })

        await test.step('the listing label focuses the listing box, and its message lands under it', async () => {
          // THEN: The listing label focuses the listing box, and its message
          // lands under it
          await page.getByRole('link', { name: 'listing' }).first().click()
          await expect(listing).not.toHaveAttribute('hidden')
          const box = listing.locator('input[name="name"]')
          await listing.locator('label', { hasText: 'Listing' }).click()
          await expect(box).toBeFocused()
          // A submit with the box empty marks the box and says why, on this view
          await listing.getByRole('button', { name: /submit|save/i }).click()
          await expect(box).toHaveAttribute('aria-invalid', 'true')
          await expect(box).toHaveAccessibleDescription(/\S/)
          // The message is drawn on this view, under the box it describes
          const message = listing.locator('[id^="dc-error-"]')
          await expect(message).toHaveCount(1)
          await expect(message).toBeVisible()
          await expect(register.locator('[id^="dc-error-"]')).toHaveCount(0)
          // And the box its label names is the one the listing is written from
          await listing.getByLabel('Listing').fill('Night Heron')
          await listing.getByRole('button', { name: /submit|save/i }).click()
          await expect(page.getByText('Vessel listed')).toBeVisible()
        })
      } finally {
        await cleanup()
      }
    }
  )

  test(
    "CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-006: a page routed by a slug field is drawn and played at its first seeded record's slug, and one whose filter keeps no seeded record is skipped and named while every other page is written",
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      test.setTimeout(240_000)
      // GIVEN: A notice board whose notice page is routed by each post's slug,
      // and a community page whose filter keeps none of the two seeded posts
      const { dir, cleanup } = await scratch()
      try {
        // WHEN: Its pages are exported from the seed folder as a stateful prototype
        const { bundleDir, output, board } = await exportPrototype(dir, NOTICE_CONSOLE, NOTICE_SEED)

        await test.step('the notice page is drawn at the first seeded post, addressed by its slug', async () => {
          // THEN: The notice page is drawn at the first seeded post, addressed by its slug
          expect(shownText((await defaultBoardOf(bundleDir, 'post')).html)).toContain(
            'Tide warning'
          )
        })

        await test.step('the community page is skipped and named, and nothing else is', async () => {
          // THEN: The community page is skipped and named, and nothing else is
          const named = output.split('\n').filter((line) => /\bcommunity\b/.test(line))
          expect(named, `the output does not name the skipped page:\n${output}`).toHaveLength(1)
          expect(named[0]).toMatch(/skipped/i)
          expect(await boardsOfPage(bundleDir, 'community')).toEqual([])
          expect(await boardsOfPage(bundleDir, 'notices')).not.toEqual([])
        })

        await test.step('on the Prototype board, a link to a post by its slug opens that post', async () => {
          // THEN: On the Prototype board, a link to a post by its slug opens that post
          await playBoard(page, board)
          await viewOn(page, 'notices').getByRole('link', { name: 'Read the tide warning' }).click()
          await expect(viewOn(page, 'post')).not.toHaveAttribute('hidden')
          await expect(viewOn(page, 'post').getByRole('heading', { level: 1 })).toHaveText(
            'Tide warning'
          )
        })
      } finally {
        await cleanup()
      }
    }
  )

  test(
    "CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-007: a page drawn from a content folder is drawn at its first file's slug, and one whose folder holds no file is skipped and named while every other page is written",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: A harbour handbook whose chapter page is drawn from a content
      // folder of two chapters, and a drafts page whose folder holds no file
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, HANDBOOK_CONSOLE, 'yaml')
        await writeSeedFolder(dir, HANDBOOK_FILES, '.')
        await mkdir(join(dir, 'content', 'drafts'), { recursive: true })

        // WHEN: Its pages are exported, from the folder the config sits in
        const bundleDir = join(dir, 'design-system')
        const result = await captureCliCommand(
          'design-system',
          [configPath, '--format', 'bundle', '--pages', '--output', bundleDir],
          { cwd: dir }
        )

        // THEN: The export succeeds rather than writing nothing
        expect(result.exitCode, outputOf(result)).toBe(0)

        await test.step('the chapter page is drawn at the first chapter of its folder', async () => {
          // THEN: The chapter page is drawn at the first chapter of its folder
          const drawing = await readFile(join(bundleDir, 'pages', 'chapter.page.html'), 'utf-8')
          expect(shownText(drawing)).toContain('Every vessel moors bow first.')
          expect(shownText(drawing)).not.toContain('High water falls at noon')
        })

        await test.step('the drafts page is skipped and named', async () => {
          // THEN: The drafts page is skipped and named
          const named = outputOf(result)
            .split('\n')
            .filter((line) => /\bdraft\b/.test(line))
          expect(
            named,
            `the output does not name the skipped page:\n${outputOf(result)}`
          ).toHaveLength(1)
          expect(named[0]).toMatch(/skipped/i)
          expect(await boardsOfPage(bundleDir, 'draft')).toEqual([])
        })
      } finally {
        await cleanup()
      }
    }
  )

  test(
    "CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-008: a link written with a supported language segment names the page it leads to and opens that page's view on the Prototype board",
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      test.setTimeout(240_000)
      // GIVEN: A bilingual harbour site whose home page links to its about
      // page as /en/about, the address the router serves
      const { dir, cleanup } = await scratch()
      try {
        // WHEN: It is exported as a stateful prototype
        const { bundleDir, board } = await exportPrototype(dir, PLAY_SITE)

        await test.step('the link on the home board names the about page', async () => {
          // THEN: The link on the home board names the about page
          const home = (await defaultBoardOf(bundleDir, 'home')).html
          const link = /<a\b[^>]*data-sovrium-href="\/en\/about"[^>]*>/.exec(home)?.[0]
          expect(link, 'the home board draws no /en/about link').toBeDefined()
          expect(link).toContain('data-sovrium-page="about"')
        })

        await test.step('on the Prototype board, the link opens the about view', async () => {
          // THEN: On the Prototype board, the link opens the about view
          await playBoard(page, board)
          // The control: the home view is the one shown
          await expect(viewOn(page, 'home')).not.toHaveAttribute('hidden')
          await viewOn(page, 'home').getByRole('link', { name: 'About, in English' }).click()
          await expect(viewOn(page, 'about')).not.toHaveAttribute('hidden')
          await expect(viewOn(page, 'home')).toHaveAttribute('hidden')
          await expect(viewOn(page, 'about').getByRole('heading', { level: 1 })).toHaveText(
            'About the harbour'
          )
        })
      } finally {
        await cleanup()
      }
    }
  )

  test(
    "CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-009: a sign-in form on the Prototype board validates its fields, then signs in as the role the board is played as and opens that role's landing view, keeping no typed credential",
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      test.setTimeout(240_000)
      // GIVEN: A harbour desk whose sign-in form lands the harbour master on
      // his desk and a crew member on her welcome page, through a role-landing
      // page the export skips because it only redirects
      const { dir, cleanup } = await scratch()
      try {
        // WHEN: It is exported as a stateful prototype and played as the harbour master
        const { board } = await exportPrototype(dir, SIGN_IN_DESK)
        await playBoard(page, board)
        const login = viewOn(page, 'login')
        const email = login.locator('input[name="email"]')
        const password = login.locator('input[name="password"]')

        await test.step('an empty sign-in says what is missing and stays on the form', async () => {
          // THEN: An empty sign-in says what is missing and stays on the form
          await login.getByRole('button', { name: 'Sign in' }).click()
          await expect(login.getByText('This field is required.').first()).toBeVisible()
          await expect(login).not.toHaveAttribute('hidden')
        })

        await test.step("a filled sign-in opens the harbour master's desk", async () => {
          // THEN: A filled sign-in opens the harbour master's desk
          await email.fill('ada@harbour.test')
          await password.fill(TYPED_PASSWORD)
          await login.getByRole('button', { name: 'Sign in' }).click()
          await expect(viewOn(page, 'desk')).not.toHaveAttribute('hidden')
          await expect(viewOn(page, 'desk').getByRole('heading', { level: 1 })).toHaveText(
            'Harbour master desk'
          )
          await expect(login).toHaveAttribute('hidden')
        })

        await test.step('the typed password is kept nowhere on the board', async () => {
          // THEN: The typed password is kept nowhere on the board
          const kept = await page.evaluate(
            (typed) =>
              Array.from(document.querySelectorAll('input, textarea')).some(
                (field) => (field as HTMLInputElement).value === typed
              ) || document.documentElement.outerHTML.includes(typed),
            TYPED_PASSWORD
          )
          expect(kept).toBe(false)
        })

        await test.step('played as a crew member, the same sign-in opens her welcome view', async () => {
          // THEN: Played as a crew member, the same sign-in opens her welcome view
          await playBoard(page, await boardPlayedAs(board, 'member'))
          await email.fill('bruno@harbour.test')
          await password.fill(TYPED_PASSWORD)
          await login.getByRole('button', { name: 'Sign in' }).click()
          await expect(viewOn(page, 'welcome').getByRole('heading', { level: 1 })).toHaveText(
            'Welcome, crew member'
          )
          await expect(viewOn(page, 'desk')).toHaveAttribute('hidden')
        })
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-010: on the Prototype board a tab shows its own panel, and a navigation menu trigger opens its links, which open their views',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      test.setTimeout(240_000)
      // GIVEN: A harbour site whose home page holds a Moorings / Sailing school
      // tab pair and an Offers menu linking to the about page
      const { dir, cleanup } = await scratch()
      try {
        // WHEN: It is exported as a stateful prototype and played
        const { board } = await exportPrototype(dir, PLAY_SITE)
        await playBoard(page, board)
        const home = viewOn(page, 'home')

        await test.step('the Sailing school tab shows its panel and hides the Moorings one', async () => {
          // THEN: The Sailing school tab shows its panel and hides the Moorings one
          // The control: the default tab's panel is the one shown
          await expect(home.getByText('Forty berths on the north quay')).toBeVisible()
          const school = home.getByRole('tab', { name: 'Sailing school' })
          await school.click()
          await expect(school).toHaveAttribute('aria-selected', 'true')
          await expect(home.getByRole('tab', { name: 'Moorings' })).toHaveAttribute(
            'aria-selected',
            'false'
          )
          await expect(home.getByText('Lessons every Saturday morning')).toBeVisible()
          await expect(home.getByText('Forty berths on the north quay')).toBeHidden()
        })

        await test.step('the Offers trigger opens its menu, whose About link opens the about view', async () => {
          // THEN: The Offers trigger opens its menu, whose About link opens the about view
          const offers = home.locator('[data-slot="navigation-menu-trigger"]', {
            hasText: 'Offers',
          })
          await expect(offers).toBeEnabled()
          await offers.click()
          await expect(offers).toHaveAttribute('aria-expanded', 'true')
          const about = page
            .locator('[data-slot="navigation-menu-content"]')
            .getByRole('link', { name: /^About/ })
          await expect(about).toBeVisible()
          await about.click()
          await expect(viewOn(page, 'about')).not.toHaveAttribute('hidden')
        })
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-011: a select field of a form on the Prototype board is an operable control whose chosen option is what the form validates and writes',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      test.setTimeout(240_000)
      // GIVEN: A harbour site whose mailing-list form requires an email and an
      // interest chosen among Moorings and Sailing school
      const { dir, cleanup } = await scratch()
      try {
        // WHEN: It is exported as a stateful prototype and played
        const { board } = await exportPrototype(dir, PLAY_SITE)
        await playBoard(page, board)
        const home = viewOn(page, 'home')
        const interest = selectControlOf(home, 'interest')

        await test.step('the interest control is drawn operable', async () => {
          // THEN: The interest control is drawn operable
          await expect(interest).toBeVisible()
          await expect(interest).toBeEnabled()
          await expect(interest).not.toHaveAttribute('aria-disabled', 'true')
        })

        await test.step('a chosen interest lets the form submit, and the row holds it', async () => {
          // THEN: A chosen interest lets the form submit, and the row holds it
          await home.locator('input[name="email"]').fill('ada@harbour.test')
          await chooseOption(interest, 'Sailing school')
          await home.getByRole('button', { name: /submit/i }).click()
          await expect(home.getByText('This field is required.')).toHaveCount(0)
          await expect(home.getByRole('status')).toBeVisible()
          await openView(page, 'signups')
          const row = viewOn(page, 'signups').locator('tbody tr', { hasText: 'ada@harbour.test' })
          await expect(row).toHaveCount(1)
          await expect(row).toContainText(/sailing/i)
        })
      } finally {
        await cleanup()
      }
    }
  )

  test(
    "CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-012: a form whose success page is written in translation keys shows its title and message in the board's language, once, however often the view is shown again",
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      test.setTimeout(240_000)
      // GIVEN: A bilingual harbour site whose newsletter form answers with a
      // success page titled $t:done.title and saying $t:done.message
      const { dir, cleanup } = await scratch()
      try {
        // WHEN: It is exported as a stateful prototype, played, and the form is sent
        const { board } = await exportPrototype(dir, NEWSLETTER_SITE)
        await playBoard(page, board)
        const home = viewOn(page, 'home')
        await home.locator('input[name="email"]').fill('ada@harbour.test')
        await home.getByRole('button', { name: /submit/i }).click()

        await test.step('the success page shows its title and message in English, never a key', async () => {
          // THEN: The success page shows its title and message in English, never a key
          await expect(home.getByText('You are on the list.', { exact: true })).toBeVisible()
          await expect(home.getByText('Done', { exact: true })).toBeVisible()
          await expect(home).not.toContainText('$t:')
        })

        await test.step('it is shown once, also after the view is left and shown again', async () => {
          // THEN: It is shown once, also after the view is left and shown again
          await expect(home.getByText('You are on the list.', { exact: true })).toHaveCount(1)
          await openView(page, 'about')
          await openView(page, 'home')
          await expect(home.getByText('You are on the list.', { exact: true })).toHaveCount(1)
          await expect(home.getByText('Done', { exact: true })).toHaveCount(1)
        })
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-013: a button starting an automation stays enabled on the Prototype board, shows its pending label then its success toast or navigation without running anything, and the export names it as not simulated',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      test.setTimeout(240_000)
      // GIVEN: A harbour site whose home page holds a button pinging the
      // harbour office with a toast, and one pinging it then opening the about page
      const { dir, cleanup } = await scratch()
      try {
        // WHEN: It is exported as a stateful prototype and played
        const { output, board } = await exportPrototype(dir, PLAY_SITE)
        await playBoard(page, board)
        const home = viewOn(page, 'home')
        const ping = home.getByRole('button', { name: 'Ping the office' })

        await test.step('the button is enabled, and pressing it shows its pending label then its toast', async () => {
          // THEN: The button is enabled, and pressing it shows its pending
          // label then its toast
          await expect(ping).toBeEnabled()
          // Every text the button shows from the press on, so a pending label
          // shown for a moment is still seen
          await ping.evaluate((button) => {
            const shown: string[] = []
            ;(window as unknown as { shownLabels: string[] }).shownLabels = shown
            new MutationObserver(() => shown.push(button.textContent?.trim() ?? '')).observe(
              button,
              {
                childList: true,
                characterData: true,
                subtree: true,
              }
            )
          })
          await ping.click()
          await expect(page.getByText('The office was pinged')).toBeVisible()
          const shown = await page.evaluate(
            () => (window as unknown as { shownLabels: string[] }).shownLabels
          )
          expect(shown).toContain('Pinging the office')
          await expect(ping).toBeEnabled()
        })

        await test.step('the button whose success navigates opens the about view', async () => {
          // THEN: The button whose success navigates opens the about view
          await home.getByRole('button', { name: 'Ping and read about us' }).click()
          await expect(viewOn(page, 'about')).not.toHaveAttribute('hidden')
        })

        await test.step('the export names the automation as not simulated', async () => {
          // THEN: The export names the automation as not simulated
          const named = output.split('\n').filter((line) => line.includes('ping-harbour-office'))
          expect(named, `the output does not name the automation:\n${output}`).not.toEqual([])
          expect(named.join('\n')).toMatch(/not (simulated|run)|only starts an automation/i)
        })
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-014: the Prototype board is played in any supported language, its language Tweak, and a link carrying another language segment opens its view in that language',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      test.setTimeout(240_000)
      // GIVEN: A harbour site written in English and French
      const { dir, cleanup } = await scratch()
      try {
        // WHEN: It is exported as a stateful prototype
        const { board } = await exportPrototype(dir, PLAY_SITE)

        await test.step('the board declares a language Tweak offering every supported language, English by default', async () => {
          // THEN: The board declares a language Tweak offering every supported
          // language, English by default
          const html = await readFile(board, 'utf-8')
          const props = JSON.parse(/data-props='([^']*)'/.exec(html)?.[1] ?? '{}') as Record<
            string,
            { readonly options?: readonly string[]; readonly default?: string }
          >
          expect(props['language']?.options).toEqual(['en', 'fr'])
          expect(props['language']?.default).toBe('en')
        })

        await test.step('played in French, every view reads its French copy', async () => {
          // THEN: Played in French, every view reads its French copy
          await playBoard(page, await boardTweaked(board, 'language', 'fr'))
          await expect(viewOn(page, 'home').getByRole('heading', { level: 1 })).toHaveText(
            'Bienvenue à bord'
          )
          await openView(page, 'about')
          await expect(viewOn(page, 'about').getByRole('heading', { level: 1 })).toHaveText(
            'À propos du port'
          )
        })

        await test.step('played in English, the /fr/about link opens the about view in French', async () => {
          // THEN: Played in English, the /fr/about link opens the about view in French
          await playBoard(page, board)
          // The control: played in English, the home view reads its English copy
          await expect(viewOn(page, 'home').getByRole('heading', { level: 1 })).toHaveText(
            'Welcome aboard'
          )
          await viewOn(page, 'home').getByRole('link', { name: 'À propos, en français' }).click()
          await expect(viewOn(page, 'about')).not.toHaveAttribute('hidden')
          await expect(viewOn(page, 'about').getByRole('heading', { level: 1 })).toHaveText(
            'À propos du port'
          )
        })
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-015: a link of a record view naming its own route parameter keeps the record the view draws',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      test.setTimeout(240_000)
      // GIVEN: A task board whose task page links to its own history tab as
      // /tasks/$param.id?tab=history
      const { dir, cleanup } = await scratch()
      try {
        // WHEN: It is exported from two seeded tasks as a stateful prototype,
        // played, and the Write spec task is opened
        const { board } = await exportPrototype(dir, TASK_DESK, TASK_SEED)
        await playBoard(page, board)
        await openTask(page, 'Write spec')
        const task = viewOn(page, 'task')
        // The control: the task view draws the task it was opened at
        await expect(task.getByRole('heading', { level: 1 })).toHaveText('Write spec')

        // THEN: The link names the record, never the view's placeholder id...
        const history = task.getByRole('link', { name: 'History tab' })
        await expect(history).not.toHaveAttribute('data-sovrium-href', /dcrecord/)

        // ...and following it keeps the view on Write spec
        await history.click()
        await expect(task).not.toHaveAttribute('hidden')
        await expect(task.getByRole('heading', { level: 1 })).toHaveText('Write spec')
      } finally {
        await cleanup()
      }
    }
  )

  test(
    "CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-016: an address's query on the Prototype board is part of the view's state, so a part shown on one query value replaces the part shown on another",
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      test.setTimeout(240_000)
      // GIVEN: A task board whose task page shows a checklist on its details
      // tab and the task's changes on its history tab
      const { dir, cleanup } = await scratch()
      try {
        // WHEN: It is exported as a stateful prototype, played, and Write spec is opened
        const { board } = await exportPrototype(dir, TASK_DESK, TASK_SEED)
        await playBoard(page, board)
        await openTask(page, 'Write spec')
        const task = viewOn(page, 'task')

        // THEN: Opened without a query, the view is on its default details tab
        await expect(task.getByText('Checklist for this task')).toBeVisible()
        await expect(task.getByText('Changes made to this task')).toHaveCount(0)

        // AND: Following ?tab=history shows the history part instead
        await task.getByRole('link', { name: 'History tab' }).click()
        await expect(task.getByText('Changes made to this task')).toBeVisible()
        await expect(task.getByText('Checklist for this task')).toHaveCount(0)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-017: a record view on the Prototype board draws a date field as the static board of that record draws it',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      test.setTimeout(240_000)
      // GIVEN: A task board whose task page says when the task is due
      const { dir, cleanup } = await scratch()
      try {
        // WHEN: It is exported from two seeded tasks as a stateful prototype
        const { bundleDir, board } = await exportPrototype(dir, TASK_DESK, TASK_SEED)
        // The static board of Write spec, the first seeded task, formats its due date
        const due = /Due [^.]+\./.exec(
          shownText((await defaultBoardOf(bundleDir, 'task')).html)
        )?.[0]
        expect(due, 'the static task board draws no due line').toMatch(/^Due \S.*2026/)

        // THEN: Played, the Write spec view draws the same due line
        await playBoard(page, board)
        await openTask(page, 'Write spec')
        await expect(viewOn(page, 'task').getByText(/^Due /)).toHaveText(due as string)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-018: a record view on the Prototype board draws a checkbox field from the record it is opened at',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      test.setTimeout(240_000)
      // GIVEN: A task board whose task page says whether the task is urgent,
      // seeded with an urgent task and one that is not
      const { dir, cleanup } = await scratch()
      try {
        // WHEN: It is exported as a stateful prototype and played
        const { board } = await exportPrototype(dir, TASK_DESK, TASK_SEED)
        await playBoard(page, board)

        // THEN: The urgent task reads Yes...
        await openTask(page, 'Write spec')
        await expect(viewOn(page, 'task').getByText(/^Urgent:/)).toHaveText('Urgent: Yes.')

        // ...and the other one No
        await openTask(page, 'Ship it')
        await expect(viewOn(page, 'task').getByText(/^Urgent:/)).toHaveText('Urgent: No.')
      } finally {
        await cleanup()
      }
    }
  )

  test(
    "CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-019: a record view on the Prototype board applies a part's record visibility to the record it is opened at",
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      test.setTimeout(240_000)
      // GIVEN: A task board whose task page shows the note only when the task has one
      const { dir, cleanup } = await scratch()
      try {
        // WHEN: It is exported as a stateful prototype and played
        const { board } = await exportPrototype(dir, TASK_DESK, TASK_SEED)
        await playBoard(page, board)

        // THEN: A task without a note draws no note line...
        await openTask(page, 'Write spec')
        // The control: the view draws Write spec
        await expect(viewOn(page, 'task').getByRole('heading', { level: 1 })).toHaveText(
          'Write spec'
        )
        await expect(viewOn(page, 'task').getByText(/^Note:/)).toHaveCount(0)

        // ...and a task with one draws it
        await openTask(page, 'Ship it')
        await expect(viewOn(page, 'task').getByText(/^Note:/)).toHaveText('Note: Shipped')
      } finally {
        await cleanup()
      }
    }
  )

  test(
    "CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-020: on the Prototype board a create form adds its row and a record's edit form, drawn with its fields' own controls, changes the row, and every view reads the change",
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      test.setTimeout(240_000)
      // GIVEN: A task board with a New task form on its grid, and an edit form
      // changing a task's status and note on its task page
      const { dir, cleanup } = await scratch()
      try {
        // WHEN: It is exported as a stateful prototype and played
        const { board } = await exportPrototype(dir, TASK_DESK, TASK_SEED)
        await playBoard(page, board)
        const tasks = viewOn(page, 'tasks')

        await test.step('the New task form adds its task to the grid', async () => {
          // THEN: The New task form adds its task to the grid
          await openView(page, 'tasks')
          await tasks.getByLabel('Title').fill('Call the pilot')
          await tasks.getByRole('button', { name: /submit/i }).click()
          await expect(tasks).not.toHaveAttribute('hidden')
          await expect(tasks.locator('tbody tr', { hasText: 'Call the pilot' })).toHaveCount(1)
        })

        await test.step("the edit form draws the status as a select of the field's options", async () => {
          // THEN: The edit form draws the status as a select of the field's options
          await openTask(page, 'Write spec')
          const status = selectControlOf(viewOn(page, 'task'), 'status')
          await expect(status).toBeVisible()
          await expect(status).toBeEnabled()
        })

        await test.step('saving the edit form changes the task, and the grid reads the change', async () => {
          // THEN: Saving the edit form changes the task, and the grid reads the change
          const task = viewOn(page, 'task')
          await chooseOption(selectControlOf(task, 'status'), 'done')
          await task.getByRole('button', { name: 'Save' }).click()
          await expect(tasks).not.toHaveAttribute('hidden')
          await expect(tasks.locator('tbody tr', { hasText: 'Write spec' })).toContainText('done')
        })
      } finally {
        await cleanup()
      }
    }
  )

  test(
    "CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-021: a grid's seeded cells are drawn with their column's format, on the page's board and on the Prototype board",
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      test.setTimeout(240_000)
      // GIVEN: A task board whose grid shows each task's due date as a short date
      const { dir, cleanup } = await scratch()
      try {
        // WHEN: It is exported from two seeded tasks as a stateful prototype,
        // the clock on 22 October 2026
        const { bundleDir, board } = await exportPrototype(dir, TASK_DESK, TASK_SEED)

        await test.step('the tasks board draws each due date as a short date, never a timestamp', async () => {
          // THEN: The tasks board draws each due date as a short date, never a timestamp
          const shown = shownText((await defaultBoardOf(bundleDir, 'tasks')).html)
          // The control: the grid's rows are drawn
          expect(shown).toContain('Write spec')
          expect(shown).toContain('Oct 24')
          expect(shown).toContain('Oct 21')
          expect(shown).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:/)
        })

        await test.step('the Prototype grid draws the same', async () => {
          // THEN: The Prototype grid draws the same
          await playBoard(page, board)
          await openView(page, 'tasks')
          const rows = viewOn(page, 'tasks').locator('tbody tr')
          await expect(rows.filter({ hasText: 'Write spec' })).toContainText('Oct 24')
          await expect(rows.filter({ hasText: 'Ship it' })).toContainText('Oct 21')
          await expect(viewOn(page, 'tasks').locator('tbody')).not.toContainText(
            /\d{4}-\d{2}-\d{2}T/
          )
        })
      } finally {
        await cleanup()
      }
    }
  )

  test(
    "CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-022: a record view draws a formula printed as money, a rollup of a currency field, a clock duration and the record's created and changed instants as the served page prints them, on the page's board and on the Prototype board",
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      test.setTimeout(300_000)
      // GIVEN: A harbour ledger whose vessel page prints the weekly rate (a
      // formula printed as money), the charges total (a rollup of a euro
      // field), the turnaround (a duration read as h:mm:ss) and when the
      // record was created and last changed, seeded with Aurora
      const { dir, cleanup } = await scratch()
      try {
        // WHEN: The app serves Aurora's page, seeded and read at HARBOUR_NOW
        const served = await servedLedgerLines(page, dir)
        // The control: the served page formats every line, so the comparison
        // below is with formatted text, never with an empty or raw value
        expect(served['Weekly rate']).toBe('Weekly rate $843.50.')
        expect(served.Charges).toBe('Charges €1,250.25.')
        expect(served.Turnaround).toBe('Turnaround 1:30:30.')
        expect(served.Registered).toMatch(/^Registered Oct 22, 2026\b/)

        // AND: The same files are exported at HARBOUR_NOW as a stateful prototype
        const { bundleDir, board } = await exportPrototype(dir, HARBOUR_LEDGER, HARBOUR_LEDGER_SEED)

        await test.step("the vessel page board prints the record's created instant as the served page does", async () => {
          // THEN: The page's own board writes each value and the created
          // instant exactly as the served page does
          const shown = shownText((await defaultBoardOf(bundleDir, 'vessel')).html)
          for (const prefix of ['Weekly rate', 'Charges', 'Turnaround', 'Registered'] as const) {
            expect(shown, `the vessel board's "${prefix}" line`).toContain(served[prefix])
          }
        })

        await test.step('the Prototype record view prints every line as the served page does', async () => {
          // THEN: Played, Aurora's record view prints the money, the inherited
          // euro, the clock form and the created instant as the served page
          await playBoard(page, board)
          await openView(page, 'vessels')
          await viewOn(page, 'vessels').locator('tbody tr', { hasText: 'Aurora' }).first().click()
          const vessel = viewOn(page, 'vessel')
          await expect(vessel).not.toHaveAttribute('hidden')
          for (const prefix of ['Weekly rate', 'Charges', 'Turnaround', 'Registered'] as const) {
            await expect(ledgerLine(vessel, prefix), `the Prototype "${prefix}" line`).toHaveText(
              served[prefix]
            )
          }

          // AND: A seeded record was never changed after it was created, so
          // its changed instant reads its created one, written the way the
          // served page writes a changed instant
          const created = served.Registered.slice('Registered '.length)
          await expect(ledgerLine(vessel, 'Updated')).toHaveText(`Updated ${created}`)
          expect(timestampShape(`Updated ${created}`)).toBe(timestampShape(served.Updated))
        })
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-023: with --as naming a seeded account’s email, every page is drawn as that seeded account, whose name fills $currentUser and whose rows an owner filter keeps, the canvas imported back unedited changes nothing, and an --as naming no seeded account or given without --seed is refused and writes nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: The harbour console and its seed folder, whose first admin is
      // Ada Martin and whose skipper Bruno Lefebvre skippers Marlow Tug Seven
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, HARBOUR_CONSOLE)
        const seed = await writeSeedFolder(dir, HARBOUR_SEED)

        // WHEN: The bundle is exported as Bruno
        const { bundleDir, result } = await exportBundle(configPath, dir, {
          pages: true,
          extra: ['--seed', seed, '--now', HARBOUR_NOW, '--as', 'bruno@harbour.example'],
        })
        expect(result.exitCode, outputOf(result)).toBe(0)
        const fleet = await readFile(join(bundleDir, 'pages', 'fleet.page.html'), 'utf-8')

        await test.step('a page closed to his role is skipped and named, not drawn', async () => {
          // THEN: The admin-only ledger gets no board, and a Note names it and Bruno
          expect(await boardsOfPage(bundleDir, 'ledger')).toEqual([])
          const note = outputOf(result)
            .split('\n')
            .find((line) => line.includes('Note:') && line.includes('ledger'))
          expect(note, outputOf(result)).toContain('bruno@harbour.example')
        })

        await test.step('the greeting names Bruno, not the seeded admin', async () => {
          // THEN: The fleet page greets Bruno, on the page drawing and on its board
          expect(shownText(fleet)).toContain('On watch: Bruno Lefebvre')
          expect(shownText(fleet)).not.toContain('Ada Martin')
          expect(shownText((await defaultBoardOf(bundleDir, 'fleet')).html)).toContain(
            'Bruno Lefebvre'
          )
        })

        await test.step('the owner-filtered grid keeps only the vessel he skippers', async () => {
          // THEN: "My vessels" lists Marlow Tug Seven alone
          const id = await nodeIdOf(bundleDir, 'fleet', 'my-vessels')
          const at = fleet.indexOf(`data-sovrium-id="${id}"`)
          expect(at, 'the owner-filtered grid is not drawn').toBeGreaterThan(-1)
          const mine = shownText(fleet.slice(at, fleet.indexOf('</table>', at)))
          expect(mine).toContain(SEEDED_VESSELS[1])
          expect(mine).not.toContain(SEEDED_VESSELS[0])
          expect(mine).not.toContain(SEEDED_VESSELS[2])
        })

        await test.step('the canvas drawn as Bruno, imported back unedited, changes nothing', async () => {
          // THEN: Every board is unchanged: the import compares against a
          // drawing made as the same account
          const report = await expectPageReport(canvasDirOf(bundleDir), configPath, ['--dry-run'])
          for (const verdict of report.boards ?? []) {
            expect(verdict.unchanged, verdict.drawing).toBe(true)
          }
        })

        await test.step('an --as naming no seeded account is refused by name', async () => {
          // WHEN: The export names an address the seed folder does not hold
          const unknown = await exportBundle(configPath, dir, {
            pages: true,
            extra: ['--seed', seed, '--as', 'claire@harbour.example'],
            name: 'unknown',
          })

          // THEN: It is refused naming the address, and nothing is written
          expect(unknown.result.exitCode).toBe(1)
          expect(outputOf(unknown.result)).toContain('claire@harbour.example')
          expect(outputOf(unknown.result)).toContain('Nothing was written')
          await expect(stat(unknown.bundleDir)).rejects.toThrow()
        })

        await test.step('an --as without --seed is refused, naming --seed', async () => {
          // WHEN: The export names an account but no seed folder to find it in
          const unseeded = await exportBundle(configPath, dir, {
            pages: true,
            extra: ['--as', 'bruno@harbour.example'],
            name: 'unseeded',
          })

          // THEN: It is refused naming --seed, and nothing is written
          expect(unseeded.result.exitCode).toBe(1)
          expect(outputOf(unseeded.result)).toContain('--seed')
          expect(outputOf(unseeded.result)).toContain('Nothing was written')
          await expect(stat(unseeded.bundleDir)).rejects.toThrow()
        })
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-024: drawn as a seeded account, a record page gets a board for each seeded record that account may read and none for a record its row rule hides, named in a Note line, and the export still succeeds',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: The guarded console, whose skipper reads only the vessels he
      // skippers, and its seed folder: Kestrel Dawn is Ada's, Marlow Tug Seven
      // is Bruno's, Saint-Malo Pilot is nobody's
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, GUARDED_CONSOLE)
        const seed = await writeSeedFolder(dir, GUARDED_SEED)

        // WHEN: The bundle is exported as Bruno
        const { bundleDir, result } = await exportBundle(configPath, dir, {
          pages: true,
          extra: ['--seed', seed, '--now', HARBOUR_NOW, '--as', 'bruno@harbour.example'],
        })

        // THEN: The export succeeds, although the vessel page answers "no page" for
        // the vessels Bruno cannot read
        expect(result.exitCode, outputOf(result)).toBe(0)

        // AND: The vessel page has one board, Marlow Tug Seven's
        const boards = await boardsOfPage(bundleDir, 'vessel')
        expect(boards).toHaveLength(1)
        const shown = shownText(boards[0]?.html ?? '')
        expect(shown).toContain(SEEDED_VESSELS[1])
        expect(shown).not.toContain(SEEDED_VESSELS[0])
        expect(shown).not.toContain(SEEDED_VESSELS[2])

        // AND: A Note line names the page, the account and the two records left out
        const notes = notesNaming(outputOf(result), 'vessels')
        expect(notes, outputOf(result)).toHaveLength(1)
        expect(notes[0]).toContain('vessel')
        expect(notes[0]).toContain('bruno@harbour.example')
        expect(notes[0]).toContain('2')
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-025: drawn as a seeded account, a grid with no filter of its own lists only the rows that account’s row rule admits, a relationship never names a row it cannot read, a field its role cannot read is not drawn, and the Prototype board holds and plays only that account’s view',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: The guarded console with a roster page: a grid of every vessel
      // (no filter of its own) and a grid of every incident naming its vessel.
      // Bruno, a skipper, reads only the vessels he skippers (Marlow Tug
      // Seven) and never a call sign; two incidents are Kestrel Dawn's and one
      // is Marlow's
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, ROSTER_CONSOLE)
        const seed = await writeSeedFolder(dir, ROSTER_SEED)

        // WHEN: The bundle is exported as Bruno, with the Prototype board
        const { bundleDir, result } = await exportBundle(configPath, dir, {
          pages: true,
          extra: [
            '--seed',
            seed,
            '--now',
            HARBOUR_NOW,
            '--as',
            'bruno@harbour.example',
            '--prototype=app',
          ],
        })
        expect(result.exitCode, outputOf(result)).toBe(0)
        const roster = shownText(
          await readFile(join(bundleDir, 'pages', 'roster.page.html'), 'utf-8')
        )
        // The control: the page is drawn, with his vessel and every incident title
        expect(roster).toContain(SEEDED_VESSELS[1])
        expect(roster).toContain(ROSTER_INCIDENTS[0])
        expect(roster).toContain(ROSTER_INCIDENTS[2])

        // THEN: The vessel grid lists no vessel his row rule hides
        expect.soft(roster, 'a vessel Bruno cannot read is drawn').not.toContain(SEEDED_VESSELS[2])

        // AND: No incident names the vessel he cannot read, while his own is named
        expect
          .soft(roster, 'a relationship names a row Bruno cannot read')
          .not.toContain(SEEDED_VESSELS[0])

        // AND: No call sign is drawn, not even his own vessel's
        expect.soft(roster, 'a field his role cannot read is drawn').not.toContain('MTS-007')
        expect.soft(roster).not.toContain('FKD-221')

        // AND: The Prototype board's store holds only what he may read
        const prototype = await readFile(await prototypeBoardOf(bundleDir), 'utf-8')
        for (const hidden of [SEEDED_VESSELS[0], SEEDED_VESSELS[2], 'FKD-221', 'MTS-007']) {
          expect.soft(prototype, `the Prototype board holds ${hidden}`).not.toContain(hidden)
        }

        // AND: It is played as his role only: its role Tweak offers no other
        const props = JSON.parse(/data-props='([^']*)'/.exec(prototype)?.[1] ?? '{}') as Record<
          string,
          { readonly options?: readonly string[] }
        >
        expect.soft(props['role']?.options).toEqual(['skipper'])
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-026: drawn as a seeded account, a Prototype record view that account’s rules refuse is never redrawn as another reader, so nothing only another role sees reaches the board, and a role state board, which would draw another account, is refused',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: The roster console whose vessel page also holds a note only
      // the harbour master is shown; Bruno, a skipper, reads only his vessel,
      // so the Prototype board's placeholder vessel is one his rule refuses
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, NOTED_ROSTER_CONSOLE)
        const seed = await writeSeedFolder(dir, ROSTER_SEED)

        // WHEN: The bundle is exported as Bruno, with the Prototype board
        const { bundleDir, result } = await exportBundle(configPath, dir, {
          pages: true,
          extra: [
            '--seed',
            seed,
            '--now',
            HARBOUR_NOW,
            '--as',
            'bruno@harbour.example',
            '--prototype=app',
          ],
        })
        expect(result.exitCode, outputOf(result)).toBe(0)

        // THEN: The harbour master's note is on no board and not in the
        // Prototype board, whose vessel view was not redrawn as an administrator
        const prototype = await readFile(await prototypeBoardOf(bundleDir), 'utf-8')
        expect(prototype, 'the Prototype board shows the harbour master’s note').not.toContain(
          MASTER_NOTE
        )
        for (const board of await boardsOfPage(bundleDir, 'vessel')) {
          expect(board.html, board.file).not.toContain(MASTER_NOTE)
        }

        // AND: One Note line says the vessel view is drawn without its record
        // view, naming the page and the account
        const note = outputOf(result)
          .split('\n')
          .find((line) => line.includes('Note:') && line.includes('Prototype'))
        expect(note, outputOf(result)).toBeDefined()
        expect(note).toContain('vessel')
        expect(note).toContain('bruno@harbour.example')

        // WHEN: The same export also asks for a board of the fleet page as an admin
        const roled = await exportBundle(configPath, dir, {
          pages: true,
          extra: ['--seed', seed, '--as', 'bruno@harbour.example', '--state', 'fleet:role=admin'],
          name: 'roled',
        })

        // THEN: It is refused naming both flags, and nothing is written
        expect(roled.result.exitCode).toBe(1)
        expect(outputOf(roled.result)).toContain('--as')
        expect(outputOf(roled.result)).toContain('role=admin')
        expect(outputOf(roled.result)).toContain('Nothing was written')
        await expect(stat(roled.bundleDir)).rejects.toThrow()
      } finally {
        await cleanup()
      }
    }
  )

  test(
    "CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-027: a page whose access names only the app's admin-equivalent custom role is drawn like any open page, and the export is written",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A harbour app whose top custom role, `operator` (level 80), is
      // its admin-equivalent role, beside a `skipper` role; its operations page
      // opens to operators only
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, {
          name: 'harbour-operations',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            roles: [
              { name: 'operator', level: 80 },
              { name: 'skipper', level: 20 },
            ],
            defaultRole: 'skipper',
          },
          pages: [
            {
              name: 'home',
              path: '/',
              components: [{ type: 'text', content: 'Welcome aboard' }],
            },
            {
              name: 'operations',
              path: '/operations',
              access: { require: ['operator'], redirectTo: '/login' },
              components: [{ type: 'text', content: 'Berth allocation for today' }],
            },
          ],
        })

        // WHEN: The bundle is exported with its pages
        const { bundleDir, result } = await exportBundle(configPath, dir, { pages: true })

        // THEN: It is written with both app pages
        expect(result.exitCode, outputOf(result)).toBe(0)
        expect(outputOf(result)).toContain('2 app pages')
        expect(outputOf(result)).not.toContain('could not be drawn')

        // AND: The operations page has its board, drawing its own text
        const board = await defaultBoardOf(bundleDir, 'operations')
        expect(shownText(board.html)).toContain('Berth allocation for today')
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-028: a page whose access names only a custom role below the admin level is drawn as the sample person in that role, never stopping the export',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An app whose one custom role, `partner` (level 20), is not
      // admin-equivalent, and whose members page opens to partners only
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, {
          name: 'harbour-partners',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            roles: [{ name: 'partner', level: 20 }],
            defaultRole: 'partner',
          },
          pages: [
            {
              name: 'home',
              path: '/',
              components: [{ type: 'text', content: 'Welcome aboard' }],
            },
            {
              name: 'members-only',
              path: '/members',
              access: { require: ['partner'], redirectTo: '/login' },
              components: [{ type: 'text', content: 'Moorings reserved for partners' }],
            },
          ],
        })

        // WHEN: The bundle is exported with its pages
        const { bundleDir, result } = await exportBundle(configPath, dir, { pages: true })

        // THEN: It is written with both app pages, the gated one not stopping it
        expect(result.exitCode, outputOf(result)).toBe(0)
        expect(outputOf(result)).toContain('2 app pages')
        expect(outputOf(result)).not.toContain('could not be drawn')

        // AND: The members page has its board, drawn as a partner would see it
        const board = await defaultBoardOf(bundleDir, 'members-only')
        expect(shownText(board.html)).toContain('Moorings reserved for partners')

        // AND: The open page is drawn too
        expect(shownText((await defaultBoardOf(bundleDir, 'home')).html)).toContain(
          'Welcome aboard'
        )
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-029: a record page whose route parameter names a field of its table is drawn at each seeded record’s value of that field, a row with no value gets no board and is counted in a Note line, a parameter naming no field is still drawn at the record id, and the canvas imported back unedited changes nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: A harbour guide whose guide page is routed by each guide's
      // slug (`/guides/:slug`, the table declares `slug`), and whose shelf page
      // is routed by a parameter naming no field (`/shelves/:shelf`), so the
      // router reads its record by id. Three guides are seeded; the second
      // has no slug yet
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, {
          name: 'harbour-guides',
          tables: [
            {
              id: 1,
              name: 'guides',
              permissions: { read: 'all' },
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                { id: 2, name: 'slug', type: 'single-line-text' },
              ],
            },
          ],
          pages: [
            {
              name: 'guide',
              path: '/guides/:slug',
              dataSource: { table: 'guides', mode: 'single', param: 'slug' },
              components: [{ type: 'text', content: 'Guide: $record.title' }],
            },
            {
              name: 'shelf',
              path: '/shelves/:shelf',
              dataSource: { table: 'guides', mode: 'single', param: 'shelf' },
              components: [{ type: 'text', content: 'Shelved: $record.title' }],
            },
          ],
        })
        const seed = await writeSeedFolder(dir, {
          'guides.yaml': [
            'records:',
            '  - key: mooring',
            '    fields: { title: Mooring at night, slug: mooring-at-night }',
            '  - key: draft',
            "    fields: { title: Unpublished tide notes, slug: '' }",
            '  - key: pilotage',
            '    fields: { title: Pilotage requests, slug: pilotage-requests }',
            '',
          ].join('\n'),
        })

        // WHEN: Its pages are exported from the seed folder
        const { bundleDir, result } = await exportBundle(configPath, dir, {
          pages: true,
          extra: ['--seed', seed, '--now', HARBOUR_NOW],
        })

        // THEN: The export succeeds: it asks for each guide by its slug, never for
        // /guides/1
        expect(result.exitCode, outputOf(result)).toBe(0)
        expect(outputOf(result)).not.toContain('could not be drawn')

        await test.step('the guide page has a board for each seeded guide with a slug', async () => {
          // THEN: The guide page's boards draw the two guides that have a
          // slug, each from the address the router serves for it
          const drawn = (await boardsOfPage(bundleDir, 'guide')).map((board) =>
            shownText(board.html)
          )
          expect(drawn.join('\n')).toContain('Guide: Mooring at night')
          expect(drawn.join('\n')).toContain('Guide: Pilotage requests')

          // AND: The guide with no slug, which the router serves at no
          // address, is on no board
          expect(drawn.join('\n')).not.toContain('Unpublished tide notes')
        })

        await test.step('one Note line counts the guide left out for its empty slug', async () => {
          // THEN: One Note line names the guide page, its slug field and the
          // one row left out
          const notes = outputOf(result)
            .split('\n')
            .filter((line) => line.includes('Note:') && /\bguide\b/.test(line))
          expect(notes, outputOf(result)).toHaveLength(1)
          expect(notes[0]).toContain('slug')
          expect(notes[0]).toMatch(/\b1\b/)
        })

        await test.step('the shelf page, whose parameter names no field, is drawn at the record id', async () => {
          // THEN: The shelf page is drawn, the guide with no slug included,
          // since its address is the record id
          const shelved = (await boardsOfPage(bundleDir, 'shelf'))
            .map((board) => shownText(board.html))
            .join('\n')
          expect(shelved).toContain('Shelved: Mooring at night')
          expect(shelved).toContain('Shelved: Unpublished tide notes')
          expect(outputOf(result)).not.toMatch(/Note:[^\n]*\bshelf\b/)
        })

        await test.step('the canvas imported back unedited changes nothing', async () => {
          // WHEN: The canvas is imported back with --pages and no --write
          const report = await expectPageReport(canvasDirOf(bundleDir), configPath, ['--dry-run'])

          // THEN: The guide page's boards are matched to it, and no board changes
          const guides = (report.boards ?? []).filter((verdict) => verdict.page === 'guide')
          expect(guides.length, JSON.stringify(report.boards)).toBeGreaterThan(0)
          for (const verdict of report.boards ?? []) {
            expect(verdict.unchanged, verdict.drawing).toBe(true)
          }
        })
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-030: a page that answers the exporting account no page is skipped and named with how to draw it while the other pages are written, unless it was named with --page, and an export where no selected page answers is refused and writes nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: An accounts app whose account page draws the reader's own
      // profile (a single record filtered on its owner), beside an open home
      // page. Ada, the admin, has no profile; Max, a member, has one
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(
          dir,
          accountsApp([
            ACCOUNT_PAGE,
            { name: 'home', path: '/', components: [{ type: 'text', content: 'Harbour home' }] },
          ])
        )
        const seed = await writeSeedFolder(dir, {
          'users.yaml': [
            'users:',
            '  - { email: ada@harbour.example, name: Ada Martin, role: admin, password: correct-horse-battery-1 }',
            '  - { email: max@harbour.example, name: Max Moreau, role: member, password: correct-horse-battery-2 }',
            '',
          ].join('\n'),
          'profiles.yaml': [
            'records:',
            '  - key: max',
            "    fields: { display_name: Max, owner: '@user:max@harbour.example' }",
            '',
          ].join('\n'),
        })

        // WHEN: Every page is exported as Ada
        const asAda = await exportBundle(configPath, dir, {
          pages: true,
          extra: ['--seed', seed, '--now', HARBOUR_NOW, '--as', 'ada@harbour.example'],
        })

        await test.step('the unanswered page is skipped and named, the bundle is written', async () => {
          // THEN: The export succeeds
          expect(asAda.result.exitCode, outputOf(asAda.result)).toBe(0)
          expect(outputOf(asAda.result)).not.toContain('could not be drawn')

          // AND: The account page has no board, and home is drawn
          expect(await boardsOfPage(asAda.bundleDir, 'account')).toEqual([])
          expect(shownText((await defaultBoardOf(asAda.bundleDir, 'home')).html)).toContain(
            'Harbour home'
          )

          // AND: One Note line names the page and Ada, says it is skipped, and
          // says how to draw it as another account
          const notes = outputOf(asAda.result)
            .split('\n')
            .filter((line) => line.includes('Note:') && /\baccount\b/.test(line))
          expect(notes, outputOf(asAda.result)).toHaveLength(1)
          expect(notes[0]).toContain('ada@harbour.example')
          expect(notes[0]).toMatch(/skipped/i)
          expect(notes[0]).toContain('--as')
          expect(notes[0]).toContain('--page account')
        })

        await test.step('the bundle imported back reports the skipped page unchanged', async () => {
          // WHEN: The canvas drawn as Ada is imported back with --pages and no --write
          const report = await expectPageReport(canvasDirOf(asAda.bundleDir), configPath, [
            '--dry-run',
          ])

          // THEN: No board changes, and the account page, which no board
          // draws, carries no change
          for (const verdict of report.boards ?? []) {
            expect(verdict.unchanged, verdict.drawing).toBe(true)
          }
          const account = report.pages.find((entry) => entry.name === 'account')
          expect(account?.added ?? []).toEqual([])
          expect(account?.removed ?? []).toEqual([])
          expect(account?.changes ?? []).toEqual([])
        })

        await test.step('exported as Max with --page account, the page is drawn', async () => {
          // WHEN: The account page alone is exported as Max, who has a profile
          const asMax = await exportBundle(configPath, dir, {
            pages: true,
            extra: ['--seed', seed, '--as', 'max@harbour.example', '--page', 'account'],
            name: 'as-max',
          })

          // THEN: It is drawn with his profile
          expect(asMax.result.exitCode, outputOf(asMax.result)).toBe(0)
          expect(shownText((await defaultBoardOf(asMax.bundleDir, 'account')).html)).toContain(
            'Hello Max'
          )
        })

        await test.step('named with --page, the unanswered page still stops the export', async () => {
          // WHEN: Ada's export names the account page
          const named = await exportBundle(configPath, dir, {
            pages: true,
            extra: ['--seed', seed, '--as', 'ada@harbour.example', '--page', 'account'],
            name: 'named',
          })

          // THEN: It is refused naming the page, and nothing is written
          expect(named.result.exitCode).toBe(1)
          expect(outputOf(named.result)).toContain('account')
          expect(outputOf(named.result)).toContain('Nothing was written')
          await expect(stat(named.bundleDir)).rejects.toThrow()
        })

        await test.step('when no selected page answers, the export is refused and writes nothing', async () => {
          // GIVEN: The same app with the account page alone
          await mkdir(join(dir, 'lone'), { recursive: true })
          const lonePath = await writeConfig(join(dir, 'lone'), accountsApp([ACCOUNT_PAGE]))

          // WHEN: It is exported as Ada
          const lone = await exportBundle(lonePath, dir, {
            pages: true,
            extra: ['--seed', seed, '--as', 'ada@harbour.example'],
            name: 'lone-export',
          })

          // THEN: It is refused naming the page, and nothing is written
          expect(lone.result.exitCode).toBe(1)
          expect(outputOf(lone.result)).toContain('account')
          expect(outputOf(lone.result)).toContain('Nothing was written')
          await expect(stat(lone.bundleDir)).rejects.toThrow()
        })
      } finally {
        await cleanup()
      }
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE test covering the scenarios above, one step per criterion, over one
  // export of a large seed folder that also holds a template-looking name
  // ============================================================================

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-REGRESSION: a developer exports a large seed folder holding template-looking text and finds every board light and every text as written',
    { tag: ['@regression', '@domain:cli'] },
    async ({ page }) => {
      test.setTimeout(300_000)
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, HOLED_CONSOLE)
        const seed = await writeSeedFolder(
          dir,
          seedWithVessels(vesselsSeed(350, HOLED_VESSEL_SEEDED))
        )
        const { bundleDir, result } = await exportBundle(configPath, dir, {
          pages: true,
          extra: ['--seed', seed, '--now', HARBOUR_NOW, '--prototype=app'],
        })
        expect(result.exitCode, outputOf(result)).toBe(0)
        const canvas = canvasDirOf(bundleDir)

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-001: the fleet grid draws the first 300 rows and the output names the cut', async () => {
          const gridId = await nodeIdOf(bundleDir, 'fleet', 'all-vessels')
          const drawing = await readFile(join(bundleDir, 'pages', 'fleet.page.html'), 'utf-8')
          // Acme {{beta}} and the first 299 coasters
          expect(drawnRowsOf(drawing, gridId)).toHaveLength(ROW_CAP)
          expect(shownText(drawing)).toContain(coaster(ROW_CAP - 1))
          expect(shownText(drawing)).not.toContain(coaster(ROW_CAP))
          const notes = notesNaming(outputOf(result), 'vessels')
          expect(notes).toHaveLength(1)
          expect(notes[0]).toContain(String(ROW_CAP))
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-002: the canvas reads back unchanged and Play shows both texts as written', async () => {
          const fleet = reportPage(await expectPageReport(canvas, configPath), 'fleet')
          expect(fleet.changes).toEqual([])
          expect(fleet.refused).toEqual([])
          await installDesignComponentHost(canvas)
          await playBoard(page, join(canvas, (await defaultBoardOf(bundleDir, 'fleet')).file))
          await expect(page.getByText(HOLED_VESSEL, { exact: true }).first()).toBeVisible()
          await expect(page.getByText(HOLED_TEXT, { exact: true })).toBeVisible()
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-003: an unreadable account or system list file stops the export naming it, nothing written', async () => {
          const harbour = await scratch()
          const harbourSeed = await writeSeedFolder(harbour.dir, HARBOUR_SEED)
          const lists = [
            join(harbourSeed, 'auth', 'apiKeys.yaml'),
            join(harbourSeed, 'system', 'device.yaml'),
          ]
          try {
            const harbourConfig = await writeConfig(harbour.dir, HARBOUR_CONSOLE)
            for (const [index, file] of lists.entries()) {
              await chmod(file, 0o000)
              const refused = await exportBundle(harbourConfig, harbour.dir, {
                pages: true,
                name: `unreadable-${index}`,
                extra: ['--seed', harbourSeed, '--now', HARBOUR_NOW],
              })
              await chmod(file, 0o644)
              expect(refused.result.exitCode, outputOf(refused.result)).toBe(1)
              expect(refused.result.stderr).toContain(basename(file))
              expect(refused.result.stderr).toContain('Nothing was written.')
              expect(await stat(refused.bundleDir).catch(() => undefined)).toBeUndefined()
            }
          } finally {
            await Promise.all(lists.map((file) => chmod(file, 0o644)))
            await harbour.cleanup()
          }
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-004: played as a skipper, the Prototype board draws and writes only what his role may', async () => {
          // Another config: the harbour console with its rules tightened, exported apart
          const guarded = await scratch()
          try {
            const guardedConfig = await writeConfig(guarded.dir, GUARDED_CONSOLE)
            const guardedSeed = await writeSeedFolder(guarded.dir, GUARDED_SEED)
            const exported = await exportBundle(guardedConfig, guarded.dir, {
              pages: true,
              extra: ['--seed', guardedSeed, '--now', HARBOUR_NOW, '--prototype=app'],
            })
            expect(exported.result.exitCode, outputOf(exported.result)).toBe(0)
            const board = await prototypeBoardOf(exported.bundleDir)
            await installDesignComponentHost(canvasDirOf(exported.bundleDir))
            await playBoard(page, await boardPlayedAs(board, 'skipper'))
            await page.getByRole('link', { name: 'Fleet' }).first().click()
            const own = await searchFleet(page, SEEDED_VESSELS[1])
            await expect(own).toHaveCount(1)
            await expect(own.first()).not.toContainText('MTS-007')
            await expect(await searchFleet(page, SEEDED_VESSELS[0])).toHaveCount(0)
            await expect(page.getByText(SEEDED_BERTH)).toHaveCount(0)
            await (await searchFleet(page, SEEDED_VESSELS[1])).first().click()
            const vesselView = page.locator('[data-dc-view="vessel"]')
            const stop = vesselView.getByRole('button', { name: 'Stop the vessel' })
            if ((await stop.count()) > 0) await stop.click()
            await expect(vesselView.getByText(/Status\s*Moored/)).toBeVisible()
          } finally {
            await guarded.cleanup()
          }
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-005: two views drawing a control for the same field keep every id unique and each label on its own view', async () => {
          // Another config: the harbour console with a listing page, exported apart
          const listed = await scratch()
          try {
            const listedConfig = await writeConfig(listed.dir, LISTING_CONSOLE)
            const listedSeed = await writeSeedFolder(listed.dir, HARBOUR_SEED)
            const exported = await exportBundle(listedConfig, listed.dir, {
              pages: true,
              extra: ['--seed', listedSeed, '--now', HARBOUR_NOW, '--prototype=app'],
            })
            expect(exported.result.exitCode, outputOf(exported.result)).toBe(0)
            await installDesignComponentHost(canvasDirOf(exported.bundleDir))
            await playBoard(page, await prototypeBoardOf(exported.bundleDir))
            const duplicated = await page.evaluate(() => {
              const counts = new Map<string, number>()
              for (const node of Array.from(document.querySelectorAll('[id]')))
                counts.set(node.id, (counts.get(node.id) ?? 0) + 1)
              return [...counts].filter(([, count]) => count > 1).map(([id]) => id)
            })
            expect(duplicated).toEqual([])
            await page.getByRole('link', { name: 'listing' }).first().click()
            const listing = page.locator('[data-dc-view="listing"]')
            await listing.locator('label', { hasText: 'Listing' }).click()
            await expect(listing.locator('input[name="name"]')).toBeFocused()
            await listing.getByLabel('Listing').fill('Night Heron')
            await listing.getByRole('button', { name: /submit|save/i }).click()
            await expect(page.getByText('Vessel listed')).toBeVisible()
          } finally {
            await listed.cleanup()
          }
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-006: a slug page is drawn and played at its first seeded post, and one whose filter keeps none is skipped and named', async () => {
          // Another config: the harbour notice board, exported apart
          const notices = await scratch()
          try {
            const exported = await exportPrototype(notices.dir, NOTICE_CONSOLE, NOTICE_SEED)
            expect(shownText((await defaultBoardOf(exported.bundleDir, 'post')).html)).toContain(
              'Tide warning'
            )
            const named = exported.output.split('\n').filter((line) => /\bcommunity\b/.test(line))
            expect(named).toHaveLength(1)
            expect(named[0]).toMatch(/skipped/i)
            expect(await boardsOfPage(exported.bundleDir, 'community')).toEqual([])
            await playBoard(page, exported.board)
            await viewOn(page, 'notices')
              .getByRole('link', { name: 'Read the tide warning' })
              .click()
            await expect(viewOn(page, 'post').getByRole('heading', { level: 1 })).toHaveText(
              'Tide warning'
            )
          } finally {
            await notices.cleanup()
          }
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-007: a content-folder page is drawn at its first file, and one whose folder is empty is skipped and named', async () => {
          // Another config: the harbour handbook, exported from its own folder
          const handbook = await scratch()
          try {
            const handbookConfig = await writeConfig(handbook.dir, HANDBOOK_CONSOLE, 'yaml')
            await writeSeedFolder(handbook.dir, HANDBOOK_FILES, '.')
            await mkdir(join(handbook.dir, 'content', 'drafts'), { recursive: true })
            const handbookBundle = join(handbook.dir, 'design-system')
            const exported = await captureCliCommand(
              'design-system',
              [handbookConfig, '--format', 'bundle', '--pages', '--output', handbookBundle],
              { cwd: handbook.dir }
            )
            expect(exported.exitCode, outputOf(exported)).toBe(0)
            const drawing = await readFile(
              join(handbookBundle, 'pages', 'chapter.page.html'),
              'utf-8'
            )
            expect(shownText(drawing)).toContain('Every vessel moors bow first.')
            const named = outputOf(exported)
              .split('\n')
              .filter((line) => /\bdraft\b/.test(line))
            expect(named).toHaveLength(1)
            expect(named[0]).toMatch(/skipped/i)
            expect(await boardsOfPage(handbookBundle, 'draft')).toEqual([])
          } finally {
            await handbook.cleanup()
          }
        })

        // Another config: the bilingual harbour site, exported apart once for the steps it plays
        const site = await scratch()
        try {
          const played = await exportPrototype(site.dir, PLAY_SITE)
          const home = viewOn(page, 'home')

          await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-008: a link with a language segment names its page and opens its view', async () => {
            const drawn = (await defaultBoardOf(played.bundleDir, 'home')).html
            const link = /<a\b[^>]*data-sovrium-href="\/en\/about"[^>]*>/.exec(drawn)?.[0]
            expect(link).toContain('data-sovrium-page="about"')
            await playBoard(page, played.board)
            await home.getByRole('link', { name: 'About, in English' }).click()
            await expect(viewOn(page, 'about').getByRole('heading', { level: 1 })).toHaveText(
              'About the harbour'
            )
          })

          await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-010: a tab shows its own panel and a navigation menu trigger opens its links', async () => {
            await playBoard(page, played.board)
            await home.getByRole('tab', { name: 'Sailing school' }).click()
            await expect(home.getByText('Lessons every Saturday morning')).toBeVisible()
            await expect(home.getByText('Forty berths on the north quay')).toBeHidden()
            const offers = home.locator('[data-slot="navigation-menu-trigger"]', {
              hasText: 'Offers',
            })
            await offers.click()
            await expect(offers).toHaveAttribute('aria-expanded', 'true')
            await page.locator('[data-slot="navigation-menu-content"]').getByRole('link').click()
            await expect(viewOn(page, 'about')).not.toHaveAttribute('hidden')
          })

          await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-011: a select field is operable and its chosen option is written', async () => {
            await playBoard(page, played.board)
            const interest = selectControlOf(home, 'interest')
            await expect(interest).toBeEnabled()
            await home.locator('input[name="email"]').fill('ada@harbour.test')
            await chooseOption(interest, 'Sailing school')
            await home.getByRole('button', { name: /submit/i }).click()
            await expect(home.getByRole('status')).toBeVisible()
            await openView(page, 'signups')
            await expect(
              viewOn(page, 'signups').locator('tbody tr', { hasText: 'ada@harbour.test' })
            ).toContainText(/sailing/i)
          })

          await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-013: an automation button shows its pending label and its toast, and the export names it', async () => {
            await playBoard(page, played.board)
            const ping = home.getByRole('button', { name: 'Ping the office' })
            await expect(ping).toBeEnabled()
            await ping.click()
            await expect(home.getByRole('button', { name: 'Pinging the office' })).toBeVisible()
            await expect(page.getByText('The office was pinged')).toBeVisible()
            const named = played.output
              .split('\n')
              .filter((line) => line.includes('ping-harbour-office'))
            expect(named.join('\n')).toMatch(/not (simulated|run)|only starts an automation/i)
          })

          await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-014: the board is played in French by its language Tweak, and a /fr link opens its view in French', async () => {
            await playBoard(page, await boardTweaked(played.board, 'language', 'fr'))
            await expect(home.getByRole('heading', { level: 1 })).toHaveText('Bienvenue à bord')
            await playBoard(page, played.board)
            await home.getByRole('link', { name: 'À propos, en français' }).click()
            await expect(viewOn(page, 'about').getByRole('heading', { level: 1 })).toHaveText(
              'À propos du port'
            )
          })
        } finally {
          await site.cleanup()
        }

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-009: a sign-in form opens the landing view of the role the board is played as and keeps no password', async () => {
          // Another config: the harbour sign-in desk, exported apart
          const desk = await scratch()
          try {
            const exported = await exportPrototype(desk.dir, SIGN_IN_DESK)
            await playBoard(page, exported.board)
            const login = viewOn(page, 'login')
            await login.getByRole('button', { name: 'Sign in' }).click()
            await expect(login.getByText('This field is required.').first()).toBeVisible()
            await login.locator('input[name="email"]').fill('ada@harbour.test')
            await login.locator('input[name="password"]').fill(TYPED_PASSWORD)
            await login.getByRole('button', { name: 'Sign in' }).click()
            await expect(viewOn(page, 'desk').getByRole('heading', { level: 1 })).toHaveText(
              'Harbour master desk'
            )
            await expect(login.locator('input[name="password"]')).toHaveValue('')
          } finally {
            await desk.cleanup()
          }
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-012: a success page written in translation keys shows its title and message once', async () => {
          // Another config: the bilingual newsletter, exported apart
          const newsletter = await scratch()
          try {
            const exported = await exportPrototype(newsletter.dir, NEWSLETTER_SITE)
            await playBoard(page, exported.board)
            const home = viewOn(page, 'home')
            await home.locator('input[name="email"]').fill('ada@harbour.test')
            await home.getByRole('button', { name: /submit/i }).click()
            await expect(home.getByText('You are on the list.', { exact: true })).toHaveCount(1)
            await expect(home.getByText('Done', { exact: true })).toHaveCount(1)
            await expect(home).not.toContainText('$t:')
          } finally {
            await newsletter.cleanup()
          }
        })

        // Another config: the harbour task board, exported apart once for the steps it plays
        const taskBoard = await scratch()
        try {
          const tasks = await exportPrototype(taskBoard.dir, TASK_DESK, TASK_SEED)
          const task = viewOn(page, 'task')

          await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-015: a record view link naming its own route parameter keeps its record', async () => {
            await playBoard(page, tasks.board)
            await openTask(page, 'Write spec')
            const history = task.getByRole('link', { name: 'History tab' })
            await expect(history).not.toHaveAttribute('data-sovrium-href', /dcrecord/)
            await history.click()
            await expect(task.getByRole('heading', { level: 1 })).toHaveText('Write spec')
          })

          await test.step("CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-016: an address's query chooses the part a record view shows", async () => {
            await playBoard(page, tasks.board)
            await openTask(page, 'Write spec')
            await expect(task.getByText('Checklist for this task')).toBeVisible()
            await expect(task.getByText('Changes made to this task')).toHaveCount(0)
            await task.getByRole('link', { name: 'History tab' }).click()
            await expect(task.getByText('Changes made to this task')).toBeVisible()
            await expect(task.getByText('Checklist for this task')).toHaveCount(0)
          })

          await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-017: a record view draws a date as the static board of its record draws it', async () => {
            const due = /Due [^.]+\./.exec(
              shownText((await defaultBoardOf(tasks.bundleDir, 'task')).html)
            )?.[0]
            expect(due).toMatch(/^Due \S.*2026/)
            await playBoard(page, tasks.board)
            await openTask(page, 'Write spec')
            await expect(task.getByText(/^Due /)).toHaveText(due as string)
          })

          await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-018: a record view draws a checkbox from the record it is opened at', async () => {
            await playBoard(page, tasks.board)
            await openTask(page, 'Write spec')
            await expect(task.getByText(/^Urgent:/)).toHaveText('Urgent: Yes.')
            await openTask(page, 'Ship it')
            await expect(task.getByText(/^Urgent:/)).toHaveText('Urgent: No.')
          })

          await test.step("CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-019: a record view applies a part's record visibility to its record", async () => {
            await playBoard(page, tasks.board)
            await openTask(page, 'Write spec')
            await expect(task.getByRole('heading', { level: 1 })).toHaveText('Write spec')
            await expect(task.getByText(/^Note:/)).toHaveCount(0)
            await openTask(page, 'Ship it')
            await expect(task.getByText(/^Note:/)).toHaveText('Note: Shipped')
          })

          await test.step("CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-020: a create form adds its row and a record's edit form, drawn with its fields' controls, changes it everywhere", async () => {
            await playBoard(page, tasks.board)
            const grid = viewOn(page, 'tasks')
            await openView(page, 'tasks')
            await grid.getByLabel('Title').fill('Call the pilot')
            await grid.getByRole('button', { name: /submit/i }).click()
            await expect(grid.locator('tbody tr', { hasText: 'Call the pilot' })).toHaveCount(1)
            await openTask(page, 'Write spec')
            await chooseOption(selectControlOf(task, 'status'), 'done')
            await task.getByRole('button', { name: 'Save' }).click()
            await expect(grid).not.toHaveAttribute('hidden')
            await expect(grid.locator('tbody tr', { hasText: 'Write spec' })).toContainText('done')
          })

          await test.step("CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-021: a grid's seeded cells are drawn with their column's format, on its board and on the Prototype board", async () => {
            const shown = shownText((await defaultBoardOf(tasks.bundleDir, 'tasks')).html)
            expect(shown).toContain('Oct 24')
            expect(shown).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:/)
            await playBoard(page, tasks.board)
            await openView(page, 'tasks')
            await expect(
              viewOn(page, 'tasks').locator('tbody tr').filter({ hasText: 'Ship it' })
            ).toContainText('Oct 21')
          })
        } finally {
          await taskBoard.cleanup()
        }

        await test.step("CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-022: a record view draws money, an inherited currency, a clock duration and the record's created and changed instants as the served page prints them", async () => {
          // Another config: the harbour ledger, served and then exported apart
          const ledger = await scratch()
          try {
            const served = await servedLedgerLines(page, ledger.dir)
            expect(served['Weekly rate']).toBe('Weekly rate $843.50.')
            expect(served.Charges).toBe('Charges €1,250.25.')
            const exported = await exportPrototype(ledger.dir, HARBOUR_LEDGER, HARBOUR_LEDGER_SEED)
            const shown = shownText((await defaultBoardOf(exported.bundleDir, 'vessel')).html)
            for (const prefix of ['Weekly rate', 'Charges', 'Turnaround', 'Registered'] as const) {
              expect(shown, `the vessel board's "${prefix}" line`).toContain(served[prefix])
            }
            await playBoard(page, exported.board)
            await openView(page, 'vessels')
            await viewOn(page, 'vessels').locator('tbody tr', { hasText: 'Aurora' }).first().click()
            const vessel = viewOn(page, 'vessel')
            for (const prefix of ['Weekly rate', 'Charges', 'Turnaround', 'Registered'] as const) {
              await expect(ledgerLine(vessel, prefix)).toHaveText(served[prefix])
            }
            const created = served.Registered.slice('Registered '.length)
            await expect(ledgerLine(vessel, 'Updated')).toHaveText(`Updated ${created}`)
          } finally {
            await ledger.cleanup()
          }
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-023: --as draws every page as the seeded account it names, the unedited canvas changes nothing, an unknown address or a missing --seed is refused', async () => {
          // Another config: the harbour console, drawn as its skipper
          const drawnAs = await scratch()
          try {
            const harbourPath = await writeConfig(drawnAs.dir, HARBOUR_CONSOLE)
            const harbourSeed = await writeSeedFolder(drawnAs.dir, HARBOUR_SEED)
            const asBruno = await exportBundle(harbourPath, drawnAs.dir, {
              pages: true,
              extra: ['--seed', harbourSeed, '--now', HARBOUR_NOW, '--as', 'bruno@harbour.example'],
            })
            expect(asBruno.result.exitCode, outputOf(asBruno.result)).toBe(0)
            const fleet = await readFile(
              join(asBruno.bundleDir, 'pages', 'fleet.page.html'),
              'utf-8'
            )
            expect(shownText(fleet)).toContain('On watch: Bruno Lefebvre')
            const id = await nodeIdOf(asBruno.bundleDir, 'fleet', 'my-vessels')
            const at = fleet.indexOf(`data-sovrium-id="${id}"`)
            const mine = shownText(fleet.slice(at, fleet.indexOf('</table>', at)))
            expect(mine).toContain(SEEDED_VESSELS[1])
            expect(mine).not.toContain(SEEDED_VESSELS[0])
            const report = await expectPageReport(canvasDirOf(asBruno.bundleDir), harbourPath, [
              '--dry-run',
            ])
            for (const verdict of report.boards ?? []) {
              expect(verdict.unchanged, verdict.drawing).toBe(true)
            }
            const unknown = await exportBundle(harbourPath, drawnAs.dir, {
              pages: true,
              extra: ['--seed', harbourSeed, '--as', 'claire@harbour.example'],
              name: 'unknown',
            })
            expect(unknown.result.exitCode).toBe(1)
            expect(outputOf(unknown.result)).toContain('claire@harbour.example')
            expect(outputOf(unknown.result)).toContain('Nothing was written')
            const unseeded = await exportBundle(harbourPath, drawnAs.dir, {
              pages: true,
              extra: ['--as', 'bruno@harbour.example'],
              name: 'unseeded',
            })
            expect(unseeded.result.exitCode).toBe(1)
            expect(outputOf(unseeded.result)).toContain('--seed')
            await expect(stat(unseeded.bundleDir)).rejects.toThrow()
          } finally {
            await drawnAs.cleanup()
          }
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-024: drawn as a seeded account, a record page gets a board only for the records its row rule admits, the rest named in one note', async () => {
          // Another config: the guarded console, whose skipper reads only his own vessels
          const guarded = await scratch()
          try {
            const guardedPath = await writeConfig(guarded.dir, GUARDED_CONSOLE)
            const guardedSeed = await writeSeedFolder(guarded.dir, GUARDED_SEED)
            const asBruno = await exportBundle(guardedPath, guarded.dir, {
              pages: true,
              extra: ['--seed', guardedSeed, '--now', HARBOUR_NOW, '--as', 'bruno@harbour.example'],
            })
            expect(asBruno.result.exitCode, outputOf(asBruno.result)).toBe(0)
            const boards = await boardsOfPage(asBruno.bundleDir, 'vessel')
            expect(boards).toHaveLength(1)
            expect(shownText(boards[0]?.html ?? '')).toContain(SEEDED_VESSELS[1])
            const notes = notesNaming(outputOf(asBruno.result), 'vessels')
            expect(notes, outputOf(asBruno.result)).toHaveLength(1)
            expect(notes[0]).toContain('bruno@harbour.example')
            expect(notes[0]).toContain('2')
          } finally {
            await guarded.cleanup()
          }
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-025: drawn as a seeded account, every grid and the Prototype board hold only the rows and fields that account may read', async () => {
          // Another config: the roster console, drawn as its skipper with the Prototype board
          const roster = await scratch()
          try {
            const rosterPath = await writeConfig(roster.dir, ROSTER_CONSOLE)
            const rosterSeed = await writeSeedFolder(roster.dir, ROSTER_SEED)
            const asBruno = await exportBundle(rosterPath, roster.dir, {
              pages: true,
              extra: [
                '--seed',
                rosterSeed,
                '--now',
                HARBOUR_NOW,
                '--as',
                'bruno@harbour.example',
                '--prototype=app',
              ],
            })
            expect(asBruno.result.exitCode, outputOf(asBruno.result)).toBe(0)
            const drawn = shownText(
              await readFile(join(asBruno.bundleDir, 'pages', 'roster.page.html'), 'utf-8')
            )
            expect(drawn).toContain(SEEDED_VESSELS[1])
            expect(drawn).toContain(ROSTER_INCIDENTS[0])
            for (const hidden of [SEEDED_VESSELS[0], SEEDED_VESSELS[2], 'MTS-007', 'FKD-221']) {
              expect(drawn).not.toContain(hidden)
            }
            const prototype = await readFile(await prototypeBoardOf(asBruno.bundleDir), 'utf-8')
            for (const hidden of [SEEDED_VESSELS[0], SEEDED_VESSELS[2], 'FKD-221', 'MTS-007']) {
              expect(prototype).not.toContain(hidden)
            }
            const props = JSON.parse(/data-props='([^']*)'/.exec(prototype)?.[1] ?? '{}') as Record<
              string,
              { readonly options?: readonly string[] }
            >
            expect(props['role']?.options).toEqual(['skipper'])
          } finally {
            await roster.cleanup()
          }
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-026: a record view the account is refused is never redrawn as another reader, and a role state board is refused with --as', async () => {
          // Another config: the roster console with a note shown to the harbour master alone
          const noted = await scratch()
          try {
            const notedPath = await writeConfig(noted.dir, NOTED_ROSTER_CONSOLE)
            const notedSeed = await writeSeedFolder(noted.dir, ROSTER_SEED)
            const asBruno = await exportBundle(notedPath, noted.dir, {
              pages: true,
              extra: [
                '--seed',
                notedSeed,
                '--now',
                HARBOUR_NOW,
                '--as',
                'bruno@harbour.example',
                '--prototype=app',
              ],
            })
            expect(asBruno.result.exitCode, outputOf(asBruno.result)).toBe(0)
            const prototype = await readFile(await prototypeBoardOf(asBruno.bundleDir), 'utf-8')
            expect(prototype).not.toContain(MASTER_NOTE)
            for (const board of await boardsOfPage(asBruno.bundleDir, 'vessel')) {
              expect(board.html, board.file).not.toContain(MASTER_NOTE)
            }
            const note = outputOf(asBruno.result)
              .split('\n')
              .find((line) => line.includes('Note:') && line.includes('Prototype'))
            expect(note).toContain('bruno@harbour.example')
            const roled = await exportBundle(notedPath, noted.dir, {
              pages: true,
              extra: [
                '--seed',
                notedSeed,
                '--as',
                'bruno@harbour.example',
                '--state',
                'fleet:role=admin',
              ],
              name: 'roled',
            })
            expect(roled.result.exitCode).toBe(1)
            expect(outputOf(roled.result)).toContain('role=admin')
            await expect(stat(roled.bundleDir)).rejects.toThrow()
          } finally {
            await noted.cleanup()
          }
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-027 + CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-028: a page closed to the admin-equivalent role, or to a custom role below it, is drawn as a reader it admits and never stops the export', async () => {
          const gated = await scratch()
          try {
            const cases = [
              {
                name: 'harbour-operations',
                roles: [
                  { name: 'operator', level: 80 },
                  { name: 'skipper', level: 20 },
                ],
                defaultRole: 'skipper',
                require: 'operator',
                page: 'operations',
                text: 'Berth allocation for today',
              },
              {
                name: 'harbour-partners',
                roles: [{ name: 'partner', level: 20 }],
                defaultRole: 'partner',
                require: 'partner',
                page: 'members-only',
                text: 'Moorings reserved for partners',
              },
            ] as const
            for (const gatedCase of cases) {
              const gatedDir = join(gated.dir, gatedCase.name)
              await mkdir(gatedDir, { recursive: true })
              const gatedPath = await writeConfig(gatedDir, {
                name: gatedCase.name,
                auth: {
                  strategies: [{ type: 'emailAndPassword' }],
                  roles: gatedCase.roles,
                  defaultRole: gatedCase.defaultRole,
                },
                pages: [
                  {
                    name: 'home',
                    path: '/',
                    components: [{ type: 'text', content: 'Welcome aboard' }],
                  },
                  {
                    name: gatedCase.page,
                    path: `/${gatedCase.page}`,
                    access: { require: [gatedCase.require], redirectTo: '/login' },
                    components: [{ type: 'text', content: gatedCase.text }],
                  },
                ],
              })
              const exported = await exportBundle(gatedPath, gatedDir, { pages: true })
              expect(exported.result.exitCode, outputOf(exported.result)).toBe(0)
              expect(outputOf(exported.result)).toContain('2 app pages')
              expect(outputOf(exported.result)).not.toContain('could not be drawn')
              const board = await defaultBoardOf(exported.bundleDir, gatedCase.page)
              expect(shownText(board.html)).toContain(gatedCase.text)
            }
          } finally {
            await gated.cleanup()
          }
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-029: a record page routed by a field of its table is drawn at each record’s value of it, an empty one counted in a note, and reads back unchanged', async () => {
          const routed = await scratch()
          try {
            const routedPath = await writeConfig(routed.dir, {
              name: 'harbour-guides',
              tables: [
                {
                  id: 1,
                  name: 'guides',
                  permissions: { read: 'all' },
                  fields: [
                    { id: 1, name: 'title', type: 'single-line-text' },
                    { id: 2, name: 'slug', type: 'single-line-text' },
                  ],
                },
              ],
              pages: [
                {
                  name: 'guide',
                  path: '/guides/:slug',
                  dataSource: { table: 'guides', mode: 'single', param: 'slug' },
                  components: [{ type: 'text', content: 'Guide: $record.title' }],
                },
                {
                  name: 'shelf',
                  path: '/shelves/:shelf',
                  dataSource: { table: 'guides', mode: 'single', param: 'shelf' },
                  components: [{ type: 'text', content: 'Shelved: $record.title' }],
                },
              ],
            })
            const routedSeed = await writeSeedFolder(routed.dir, {
              'guides.yaml': [
                'records:',
                '  - key: mooring',
                '    fields: { title: Mooring at night, slug: mooring-at-night }',
                '  - key: draft',
                "    fields: { title: Unpublished tide notes, slug: '' }",
                '  - key: pilotage',
                '    fields: { title: Pilotage requests, slug: pilotage-requests }',
                '',
              ].join('\n'),
            })
            const exported = await exportBundle(routedPath, routed.dir, {
              pages: true,
              extra: ['--seed', routedSeed, '--now', HARBOUR_NOW],
            })
            const output = outputOf(exported.result)
            expect(exported.result.exitCode, output).toBe(0)
            expect(output).not.toContain('could not be drawn')
            const guides = (await boardsOfPage(exported.bundleDir, 'guide'))
              .map((board) => shownText(board.html))
              .join('\n')
            expect(guides).toContain('Guide: Mooring at night')
            expect(guides).toContain('Guide: Pilotage requests')
            expect(guides).not.toContain('Unpublished tide notes')
            const notes = output
              .split('\n')
              .filter((line) => line.includes('Note:') && /\bguide\b/.test(line))
            expect(notes, output).toHaveLength(1)
            expect(notes[0]).toContain('slug')
            expect(notes[0]).toMatch(/\b1\b/)
            const shelved = (await boardsOfPage(exported.bundleDir, 'shelf'))
              .map((board) => shownText(board.html))
              .join('\n')
            expect(shelved).toContain('Shelved: Mooring at night')
            expect(shelved).toContain('Shelved: Unpublished tide notes')
            expect(output).not.toMatch(/Note:[^\n]*\bshelf\b/)
            const report = await expectPageReport(canvasDirOf(exported.bundleDir), routedPath, [
              '--dry-run',
            ])
            const verdicts = report.boards ?? []
            expect(verdicts.filter((verdict) => verdict.page === 'guide').length).toBeGreaterThan(0)
            for (const verdict of verdicts) {
              expect(verdict.unchanged, verdict.drawing).toBe(true)
            }
          } finally {
            await routed.cleanup()
          }
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-ROBUSTNESS-030: a page that answers the exporting account no page is skipped and named unless --page names it, and nothing is written when no page answers', async () => {
          const accounts = await scratch()
          try {
            const accountsPath = await writeConfig(
              accounts.dir,
              accountsApp([
                ACCOUNT_PAGE,
                {
                  name: 'home',
                  path: '/',
                  components: [{ type: 'text', content: 'Harbour home' }],
                },
              ])
            )
            const accountsSeed = await writeSeedFolder(accounts.dir, {
              'users.yaml': [
                'users:',
                '  - { email: ada@harbour.example, name: Ada Martin, role: admin, password: correct-horse-battery-1 }',
                '  - { email: max@harbour.example, name: Max Moreau, role: member, password: correct-horse-battery-2 }',
                '',
              ].join('\n'),
              'profiles.yaml': [
                'records:',
                '  - key: max',
                "    fields: { display_name: Max, owner: '@user:max@harbour.example' }",
                '',
              ].join('\n'),
            })
            const asAda = await exportBundle(accountsPath, accounts.dir, {
              pages: true,
              extra: ['--seed', accountsSeed, '--as', 'ada@harbour.example'],
            })
            const output = outputOf(asAda.result)
            expect(asAda.result.exitCode, output).toBe(0)
            expect(await boardsOfPage(asAda.bundleDir, 'account')).toEqual([])
            expect(shownText((await defaultBoardOf(asAda.bundleDir, 'home')).html)).toContain(
              'Harbour home'
            )
            const notes = output
              .split('\n')
              .filter((line) => line.includes('Note:') && /\baccount\b/.test(line))
            expect(notes, output).toHaveLength(1)
            expect(notes[0]).toContain('--page account')
            const report = await expectPageReport(canvasDirOf(asAda.bundleDir), accountsPath, [
              '--dry-run',
            ])
            for (const verdict of report.boards ?? []) {
              expect(verdict.unchanged, verdict.drawing).toBe(true)
            }
            const named = await exportBundle(accountsPath, accounts.dir, {
              pages: true,
              extra: ['--seed', accountsSeed, '--as', 'ada@harbour.example', '--page', 'account'],
              name: 'named',
            })
            expect(named.result.exitCode).toBe(1)
            expect(outputOf(named.result)).toContain('Nothing was written')
            await expect(stat(named.bundleDir)).rejects.toThrow()
          } finally {
            await accounts.cleanup()
          }
        })
      } finally {
        await cleanup()
      }
    }
  )
})
