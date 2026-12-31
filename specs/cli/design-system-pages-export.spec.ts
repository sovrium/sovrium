/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, posix } from 'node:path'
import { test, expect } from '@playwright/test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { designSystemBundleManifestSchema } from '@/domain/models/api/admin/design-system/bundle-manifest'
import {
  pageDesignTreeSchema,
  type PageDesignTree,
  type PageDesignTreeNode,
} from '@/domain/models/api/admin/design-system/page-design-tree'
import {
  pageNodeMapSchema,
  type PageNodeMap,
} from '@/domain/models/api/admin/design-system/page-node-map'
import { pageSidecarsManifestSchema } from '@/domain/models/api/admin/design-system/page-sidecars-manifest'
import { kitSpecimenComponent } from '@/domain/models/app/design/catalog-specimens'
import { readZip } from '@/specs/admin/design-system/_bundle'
import { captureCliCommand } from '@/specs/fixtures/cli'
import {
  describedText,
  installDesignComponentHost,
  playBoard,
  recordNetwork,
} from './_design-component-host'
import {
  DASHBOARD,
  HARBOUR_DESK,
  SETTINGS,
  QUEUE,
  QUEUE_DESK,
  RECORDS,
  SIGNED_IN_DESK,
  START_COMMAND,
  SLOTTED_DESK,
  dashboardNode,
  digestsOf,
  queueNode,
  exportBundle,
  expectPagesExport,
  listFiles,
  readJson,
  scratch,
  settingsNode,
  sha256Of,
  writeConfig,
} from './_design-system-pages'
import {
  HARBOUR_CONSOLE,
  HARBOUR_NOW,
  HARBOUR_SEED,
  SEEDED_ADMIN_PASSWORD,
  SEEDED_RADIO_KEY,
  SEEDED_VESSELS,
  boardsOfPage,
  canvasDirOf,
  defaultBoardOf,
  readCanvas,
  shownText,
  stateBoardOf,
  writeSeedFolder,
  type CanvasBoardEntry,
  type DrawnBoard,
} from './_design-system-pages-console'

/**
 * E2E Tests for `sovrium design-system --format bundle --pages`
 *
 * Source: docs/user-stories/as-developer/cli/design-system-pages-export.md
 *
 * `--pages` adds the app's pages to the design-system bundle: per page, the
 * page as Sovrium draws it, stamped with each node's id, and its design tree;
 * once, the node map holding everything a design tool must never hold. Without
 * `--pages` the bundle holds no page.
 *
 * It stays on the spawned server mode every `specs/cli` file uses: each test
 * runs the CLI against temp files, with no server, no session and no network,
 * except `-004`'s static build, which is the production render it compares
 * against.
 *
 * Decision: ADR-022 amendment A13.
 */

/** The five token adapters every bundle carries today. */
const TOKEN_ADAPTERS = ['claude-design', 'design-md', 'figma', 'style-dictionary', 'tokens-studio']

/** Every node of a design tree, depth first, in drawing order. */
const flatten = (nodes: readonly PageDesignTreeNode[]): readonly PageDesignTreeNode[] =>
  nodes.flatMap((node) => [node, ...flatten(node.children)])

/** The node of a tree with a path id. */
const treeNode = (tree: PageDesignTree, id: string): PageDesignTreeNode => {
  const node = flatten(tree.nodes).find((candidate) => candidate.id === id)
  expect(node, `the design tree holds no node ${id}`).toBeDefined()
  return node as PageDesignTreeNode
}

/** The node of a tree with a key. */
const treeNodeByKey = (tree: PageDesignTree, key: string): PageDesignTreeNode => {
  const node = flatten(tree.nodes).find((candidate) => candidate.key === key)
  expect(node, `the design tree holds no node keyed ${key}`).toBeDefined()
  return node as PageDesignTreeNode
}

/** Read and decode a page's design tree. */
const readTree = async (bundleDir: string, page: string): Promise<PageDesignTree> =>
  decodeOrThrow(pageDesignTreeSchema)(await readJson(join(bundleDir, 'pages', `${page}.tree.json`)))

/** Read and decode the node map. */
const readNodeMap = async (bundleDir: string): Promise<PageNodeMap> =>
  decodeOrThrow(pageNodeMapSchema)(await readJson(join(bundleDir, 'pages', 'node-map.json')))

/** The node map entry of a node. */
const mapEntry = (map: PageNodeMap, id: string) => {
  const entry = map.pages.flatMap((page) => page.nodes).find((candidate) => candidate.id === id)
  expect(entry, `the node map holds no entry ${id}`).toBeDefined()
  return entry as NonNullable<typeof entry>
}

/** The `data-sovrium-id` values of an HTML document, in document order. */
const stampedIds = (html: string): readonly string[] =>
  [...html.matchAll(/data-sovrium-id="([^"]+)"/g)].map((match) => match[1] ?? '')

/** An attribute value as React escapes it, read back. */
const unescapeAttribute = (value: string): string =>
  value
    .replaceAll('&quot;', '"')
    .replaceAll('&#x27;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&')

/** Every string an island's props carry, at any depth. */
const stringsOf = (value: unknown): readonly string[] => {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap(stringsOf)
  if (typeof value === 'object' && value !== null) return Object.values(value).flatMap(stringsOf)
  return []
}

/**
 * The ids a drawing carries for a design tool: its stamps, and those of the
 * markup an island carries in its props (a popover's panel is drawn there and
 * only there, where the prototype opens it), at any depth of islands.
 */
const drawnIds = (html: string): readonly string[] => [
  ...stampedIds(html),
  ...[...html.matchAll(/data-island-props="([^"]*)"/g)].flatMap((match) => {
    const props: unknown = JSON.parse(unescapeAttribute(match[1] ?? '{}'))
    return stringsOf(props).flatMap(drawnIds)
  }),
]

/**
 * The nodes of a page under a query, record or role gate: a page is drawn at
 * its default state (EXPORT-039), so the branch another state selects is left
 * out of the drawing, and its absence is no deletion.
 */
const gatedIdsOf = (page: PageNodeMap['pages'][number]): readonly string[] =>
  page.nodes.flatMap((node) => {
    const visibility = (node.visibility ?? {}) as Readonly<Record<string, unknown>>
    return ['query', 'record', 'roles'].some((gate) => gate in visibility) ? [node.id] : []
  })

/**
 * Every tree node of every mapped page whose drawing does not carry its id,
 * in the page or in the markup an island carries, but a branch its default
 * state does not select.
 */
const unstampedNodes = async (bundleDir: string, map: PageNodeMap): Promise<readonly string[]> =>
  (
    await Promise.all(
      map.pages.map(async (page) => {
        const tree = await readTree(bundleDir, page.name)
        const html = await readFile(join(bundleDir, 'pages', `${page.name}.page.html`), 'utf-8')
        const stamped = new Set(drawnIds(html))
        const gated = gatedIdsOf(page)
        return flatten(tree.nodes)
          .map((node) => node.id)
          .filter((id) => !stamped.has(id))
          .filter((id) => !gated.some((gate) => id === gate || id.startsWith(`${gate}/`)))
      })
    )
  ).flat()

/**
 * What a data island draws while it waits for its rows: the loading status a
 * table carries and the skeleton bars of every other island. A drawing for a
 * designer must never hold one.
 */
const LOADING_MARKERS = '[data-loading-status], [data-slot="skeleton"]'

/**
 * The Claude Design board of a page: the one its root names, at its default
 * state. Read from the board, never from the canvas page the board sits on,
 * which names a section once boards are grouped by section.
 */
const canvasBoardOf = async (bundleDir: string, page: string): Promise<string> =>
  join(canvasDirOf(bundleDir), (await defaultBoardOf(bundleDir, page)).file)

/** Seed rows an operator's instance holds: none may ever reach a bundle. */
const INSTANCE_TICKETS = `records:
  - key: crane
    fields:
      title: Harbour crane 7 hydraulic leak
      status: Escalated to Marlow Tugs
      priority: P1
  - key: berth
    fields:
      title: Berth 12 fender damaged by MV Kestrel
      status: Waiting on surveyor
      priority: P2
`

/**
 * The bytes of the brand's self-hosted face, a stand-in for a real `.woff2`:
 * what a bundle carries is compared byte for byte, so any unique bytes do.
 */
const BRAND_SANS_BYTES = 'harbour-brand-sans-woff2-v1'
const BRAND_MONO_BYTES = 'harbour-brand-mono-woff2-v1'

/** The stylesheet the brand serves from `public/`, its faces addressed from the site root. */
const BRAND_STYLESHEET = `@font-face {
  font-family: 'Harbour Sans';
  src: url('/fonts/harbour-sans.woff2') format('woff2');
  font-weight: 100 900;
}
@font-face {
  font-family: 'Harbour Mono';
  src: url('/fonts/harbour-mono.woff2') format('woff2');
  font-weight: 400;
}
`

/**
 * The support desk dressed in its own type: every face the kit names (`sans`
 * and `mono`) is self-hosted through one stylesheet in `public/`, so no rule
 * of the drawing uses the platform's Geist faces.
 */
const BRANDED_DESK = {
  ...HARBOUR_DESK,
  design: {
    ...HARBOUR_DESK.design,
    typeScale: {
      families: {
        sans: { family: 'Harbour Sans', fallback: 'sans-serif', url: '/assets/brand.css' },
        mono: { family: 'Harbour Mono', fallback: 'monospace', url: '/assets/brand.css' },
      },
    },
  },
} as const

/** Write the brand's stylesheet and the two face files into `<dir>/public`. */
const writeBrandFaces = async (dir: string): Promise<void> => {
  await mkdir(join(dir, 'public', 'assets'), { recursive: true })
  await mkdir(join(dir, 'public', 'fonts'), { recursive: true })
  await writeFile(join(dir, 'public', 'assets', 'brand.css'), BRAND_STYLESHEET, 'utf-8')
  await writeFile(join(dir, 'public', 'fonts', 'harbour-sans.woff2'), BRAND_SANS_BYTES, 'utf-8')
  await writeFile(join(dir, 'public', 'fonts', 'harbour-mono.woff2'), BRAND_MONO_BYTES, 'utf-8')
}

/**
 * Where a reference written in a bundle file lands, relative to the bundle:
 * `undefined` when it is absolute (`/…`), remote, or climbs out of the bundle,
 * since none of those resolves inside the directory a designer is handed.
 */
const resolveInBundle = (fromFile: string, reference: string): string | undefined => {
  if (/^(?:[a-z]+:|\/|#)/i.test(reference)) return undefined
  const resolved = posix.normalize(posix.join(posix.dirname(fromFile), reference))
  return resolved.startsWith('../') ? undefined : resolved
}

/** The `url(…)` targets of every `@font-face` rule of a stylesheet naming a family. */
const faceSources = (css: string, family: string): readonly string[] =>
  [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)]
    .map((match) => match[1] ?? '')
    .filter((body) => body.includes(family))
    .flatMap((body) =>
      [...body.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)].map((url) => url[1] ?? '')
    )

/**
 * Assert a stylesheet of the bundle declares a face for `family` whose file
 * resolves inside the bundle and holds exactly `bytes`.
 */
const expectCarriedFace = async (
  bundleDir: string,
  stylesheet: string,
  family: string,
  bytes: string
): Promise<void> => {
  const sources = faceSources(await readFile(join(bundleDir, stylesheet), 'utf-8'), family)
  expect(sources, `${stylesheet} declares no @font-face for ${family}`).not.toEqual([])
  for (const source of sources) {
    const resolved = resolveInBundle(stylesheet, source)
    expect(
      resolved,
      `${stylesheet} points ${family} at ${source}, outside the bundle`
    ).toBeDefined()
    expect(
      await readFile(join(bundleDir, resolved as string), 'utf-8'),
      `${stylesheet} → ${source}`
    ).toBe(bytes)
  }
}

/** The two marks of the desk's header, one per colour mode, as `public/` serves them. */
const MARK_LIGHT_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="#0f766e"/></svg>\n'
const MARK_DARK_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="#f0abfc"/></svg>\n'

/** The page name of {@link MARKED_DESK}. */
const MASTHEAD = 'masthead'

/**
 * The desk's masthead: its mark drawn twice, the light file hidden in dark
 * mode and the dark file shown only there, as a header carries a logo per
 * colour mode. Both files live in `public/brand/`.
 */
const MARKED_DESK = {
  name: 'harbour-desk',
  pages: [
    {
      name: MASTHEAD,
      path: '/',
      components: [
        {
          type: 'image',
          key: 'mark-light',
          props: {
            src: '/brand/mark-light.svg',
            alt: 'Harbour desk',
            width: 20,
            height: 20,
            className: 'dark:hidden',
          },
        },
        {
          type: 'image',
          key: 'mark-dark',
          props: {
            src: '/brand/mark-dark.svg',
            alt: 'Harbour desk',
            width: 20,
            height: 20,
            className: 'hidden dark:block',
          },
        },
        { type: 'text', key: 'masthead-title', element: 'h1', content: 'Harbour desk' },
      ],
    },
  ],
} as const

/** Write the two marks of {@link MARKED_DESK} into `<dir>/public/brand`. */
const writeMarks = async (dir: string): Promise<void> => {
  await mkdir(join(dir, 'public', 'brand'), { recursive: true })
  await writeFile(join(dir, 'public', 'brand', 'mark-light.svg'), MARK_LIGHT_SVG, 'utf-8')
  await writeFile(join(dir, 'public', 'brand', 'mark-dark.svg'), MARK_DARK_SVG, 'utf-8')
}

/** The `src` of the drawn `<img>` stamped with a node id, or `undefined` when it has none. */
const drawnImageSrc = (html: string, id: string): string | undefined => {
  const tag = [...html.matchAll(/<img\b[^>]*>/g)]
    .map((match) => match[0])
    .find((candidate) => candidate.includes(`data-sovrium-id="${id}"`))
  expect(tag, `no <img> is stamped ${id}`).toBeDefined()
  return /\ssrc="([^"]*)"/.exec(tag as string)?.[1]
}

/** A 600 px band of a quarterly brief, the measured block of a board height spec. */
const band = (index: number) => ({
  type: 'container',
  key: `band-${index}`,
  props: { className: 'h-[600px]' },
  children: [{ type: 'text', element: 'p', content: `Quarter ${index + 1}` }],
})

/**
 * A website a reader types that is a script, not an address: followed, it
 * would mark the board's root, which no drawing ever carries.
 */
const SCRIPT_WEBSITE =
  "javascript:void(document.documentElement.setAttribute('data-sovrium-pwned','yes'))"

/**
 * The harbour console with a listing page: its form lists a vessel with a
 * website, and a click on a listed vessel opens that website, so the address
 * a row click follows is a value typed in Play.
 */
const LISTED_HARBOUR_CONSOLE = {
  ...HARBOUR_CONSOLE,
  tables: HARBOUR_CONSOLE.tables.map((table) =>
    table.name === 'vessels'
      ? {
          ...table,
          fields: [...table.fields, { id: 9, name: 'website', type: 'single-line-text' }],
        }
      : table
  ),
  forms: [
    ...HARBOUR_CONSOLE.forms,
    {
      id: 4,
      name: 'list-vessel',
      title: 'List a vessel',
      access: { require: 'authenticated' },
      submitTo: { table: 'vessels' },
      onSuccess: { type: 'message', message: 'Vessel listed' },
      fields: [
        { kind: 'table-field', column: 'name', required: true, label: 'Listing' },
        { kind: 'table-field', column: 'website', label: 'Website' },
      ],
    },
  ],
  pages: [
    ...HARBOUR_CONSOLE.pages,
    {
      name: 'listing',
      path: '/listing',
      meta: { title: 'List a vessel' },
      access: { require: 'authenticated', redirectTo: '/login' },
      components: [
        { type: 'form', key: 'listing-form', formRef: 'list-vessel' },
        {
          type: 'table',
          key: 'listed-vessels',
          dataSource: { table: 'vessels' },
          columns: [
            { field: 'name', label: 'Listed vessel' },
            { field: 'website', label: 'Website' },
          ],
          onRowClick: { type: 'navigate', path: '$record.website' },
        },
      ],
    },
  ],
}

/** Both outputs of a CLI run, for the lines it prints about the export. */
const outputOf = (result: { readonly stdout: string; readonly stderr: string }): string =>
  `${result.stdout}\n${result.stderr}`

test.describe('US-CLI-DESIGN-SYSTEM-PAGES-EXPORT: the bundle carries the app pages', () => {
  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-001: without --pages the bundle holds no page file, --pages only adds files to it, and --pages without the bundle format is refused',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The support desk's config, exported once without --pages and
      // once with it
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, HARBOUR_DESK)
        const plain = await exportBundle(configPath, dir, { pages: false, name: 'plain' })
        expect(plain.result.exitCode).toBe(0)
        const paged = await expectPagesExport(configPath, dir, 'paged')

        // THEN: The plain bundle holds no page file, lists no page role and names
        // exactly the four token adapters
        const plainFiles = await listFiles(plain.bundleDir)
        expect(plainFiles.filter((path) => path.startsWith('pages/'))).toEqual([])
        expect(plainFiles.filter((path) => /\/(?:canvas|pages)\/|\.penpot$/.test(path))).toEqual([])
        const manifest = decodeOrThrow(designSystemBundleManifestSchema)(
          await readJson(join(plain.bundleDir, 'manifest.json'))
        )
        expect(manifest.files.filter((file) => file.role === 'page')).toEqual([])
        expect([...manifest.adapters].toSorted()).toEqual(TOKEN_ADAPTERS)

        // AND: --pages only ADDS files: every file of the plain bundle but the
        // manifest is in the paged one, byte for byte
        const plainDigests = await digestsOf(plain.bundleDir)
        const pagedDigests = await digestsOf(paged)
        for (const [path, digest] of plainDigests) {
          if (path === 'manifest.json') continue
          expect(pagedDigests.get(path), `${path} changed under --pages`).toBe(digest)
        }

        // WHEN: --pages is given to a single-document format
        const refused = await captureCliCommand('design-system', [
          configPath,
          '--format',
          'json',
          '--pages',
        ])

        // THEN: It is refused, naming the format it needs, and prints no document
        expect(refused.exitCode).toBe(1)
        expect(refused.stderr).toContain('--pages')
        expect(refused.stderr).toContain('--format bundle')
        expect(refused.stdout).not.toContain('"$schema"')
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-002: with --pages each page gets its drawing and its design tree, plus one node map, each listed in the manifest with the page role',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The support desk's two pages
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, HARBOUR_DESK)

        // WHEN: The bundle is exported with its pages
        const bundleDir = await expectPagesExport(configPath, dir)

        // THEN: Each page has its drawing and its tree, and there is one node map
        const files = await listFiles(bundleDir)
        for (const page of [DASHBOARD, SETTINGS]) {
          expect(files).toContain(`pages/${page}.page.html`)
          expect(files).toContain(`pages/${page}.tree.json`)
        }
        expect(files).toContain('pages/node-map.json')

        // AND: Every page file is listed with the page role, its size and its
        // SHA-256 matching the bytes on disk
        const manifest = decodeOrThrow(designSystemBundleManifestSchema)(
          await readJson(join(bundleDir, 'manifest.json'))
        )
        const pageFiles = files.filter((path) => path.startsWith('pages/'))
        for (const path of pageFiles) {
          const entry = manifest.files.find((file) => file.path === path)
          expect(entry?.role, `${path} is not listed as a page file`).toBe('page')
          const bytes = await readFile(join(bundleDir, path))
          expect(entry?.bytes).toBe(bytes.byteLength)
          expect(entry?.sha256).toBe(sha256Of(bytes))
        }

        // AND: Each tree and the node map decode against their contracts, and
        // name the pages the config declares, in config order
        expect((await readTree(bundleDir, DASHBOARD)).page).toBe(DASHBOARD)
        expect((await readTree(bundleDir, SETTINGS)).page).toBe(SETTINGS)
        const map = await readNodeMap(bundleDir)
        expect(map.pages.map((page) => page.name)).toEqual([DASHBOARD, SETTINGS])
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-003: --page exports only the named pages, and an unknown page name is refused naming the pages the config declares',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The support desk's two pages
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, HARBOUR_DESK)

        // WHEN: Only the dashboard is asked for
        const only = await exportBundle(configPath, dir, {
          pages: true,
          name: 'dashboard-only',
          extra: ['--page', DASHBOARD],
        })

        // THEN: The dashboard is drawn and mapped, and the settings page is not,
        // in the pages tree or in any page adapter
        expect(only.result.exitCode).toBe(0)
        const files = await listFiles(only.bundleDir)
        expect(files).toContain(`pages/${DASHBOARD}.tree.json`)
        expect(files.filter((path) => path.includes(SETTINGS))).toEqual([])
        const map = await readNodeMap(only.bundleDir)
        expect(map.pages.map((page) => page.name)).toEqual([DASHBOARD])

        // WHEN: A page the config does not declare is asked for
        const unknown = await exportBundle(configPath, dir, {
          pages: true,
          name: 'unknown',
          extra: ['--page', 'billing'],
        })

        // THEN: It is refused naming the page and the pages there are, and no
        // bundle is written
        expect(unknown.result.exitCode).toBe(1)
        expect(unknown.result.stderr).toContain('billing')
        expect(unknown.result.stderr).toContain(DASHBOARD)
        expect(unknown.result.stderr).toContain(SETTINGS)
        await expect(readFile(join(unknown.bundleDir, 'manifest.json'))).rejects.toThrow()
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-004: the drawn page stamps data-sovrium-id on every node in tree order, and the production render of the same page carries none',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The support desk exported with its pages
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, HARBOUR_DESK)
        const bundleDir = await expectPagesExport(configPath, dir)
        const tree = await readTree(bundleDir, DASHBOARD)
        const html = await readFile(join(bundleDir, 'pages', `${DASHBOARD}.page.html`), 'utf-8')

        // THEN: The drawing stamps exactly the tree's node ids, once each, in
        // the order the tree lists them
        expect(stampedIds(html)).toEqual(flatten(tree.nodes).map((node) => node.id))

        // AND: The ids are the path ids of the page entry
        expect(stampedIds(html)).toContain(dashboardNode(1))
        expect(stampedIds(html)).toContain(dashboardNode(1, 'children', 0))

        // WHEN: The same config is built as the static site a visitor loads
        const outputDir = join(dir, 'dist')
        const build = await captureCliCommand('build', [configPath], {
          env: { SOVRIUM_OUTPUT_DIR: outputDir, SOVRIUM_DATA_DIR: join(dir, '.sovrium') },
          cwd: dir,
          timeout: 110_000,
        })
        expect(build.exitCode, `${build.stdout}${build.stderr}`).toBe(0)
        // A config declaring languages is built under its locale prefix
        // (`en/<page>.html`), as every multilingual static build is.
        const production = await readFile(join(outputDir, 'en', `${DASHBOARD}.html`), 'utf-8')

        // THEN: The production page is the same page (the control: its literal
        // copy is there) and carries no node id at all
        expect(production).toContain('Every open ticket, newest first.')
        expect(production).not.toContain('data-sovrium-id')
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-005: the design tree resolves layout to tokens and carries variant, size, literal content and node keys, never bound or translated text',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The support desk exported with its pages
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, HARBOUR_DESK)
        const bundleDir = await expectPagesExport(configPath, dir)

        // WHEN: The dashboard's tree is read
        const tree = await readTree(bundleDir, DASHBOARD)

        // THEN: The KPI row's layout is read off its utilities, each on its
        // spacing token, at the base and at md
        const kpiRow = treeNode(tree, dashboardNode(1))
        expect(kpiRow).toMatchObject({ key: 'kpi-row', type: 'flex' })
        expect(kpiRow.layout?.direction?.value).toBe('row')
        expect(kpiRow.layout?.gap).toEqual({ value: '1rem', token: 'spacing.4' })
        expect(kpiRow.layout?.padding).toEqual({ value: '1.5rem', token: 'spacing.6' })
        expect(kpiRow.responsive?.['md']?.gap).toEqual({ value: '2rem', token: 'spacing.8' })

        // AND: The button carries its variant and size, and the intro its
        // literal copy
        expect(treeNode(tree, dashboardNode(2))).toMatchObject({
          key: 'export-csv',
          type: 'button',
          variant: 'outline',
          size: 'sm',
        })
        expect(treeNode(tree, dashboardNode(3)).content).toBe('Every open ticket, newest first.')

        // AND: Translated and bound text is drawn but is not tree content: the
        // tree never holds a `$t:` key or a binding expression
        expect(treeNode(tree, dashboardNode(0)).content).toBeUndefined()
        expect(treeNode(tree, dashboardNode(4)).content).toBeUndefined()
        const raw = await readFile(join(bundleDir, 'pages', `${DASHBOARD}.tree.json`), 'utf-8')
        expect(raw).not.toContain('$t:')
        expect(raw).not.toContain('$currentUser')
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-006: templates and references are drawn expanded and locked, with their provenance and placement variables in the node map',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A KPI row placing the stat-card template twice
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, HARBOUR_DESK)

        // WHEN: The bundle is exported with its pages
        const bundleDir = await expectPagesExport(configPath, dir)
        const tree = await readTree(bundleDir, DASHBOARD)
        const map = await readNodeMap(bundleDir)
        const html = await readFile(join(bundleDir, 'pages', `${DASHBOARD}.page.html`), 'utf-8')

        // THEN: Each placement is one locked node of the tree: its inside is
        // drawn, but is not the tree's to change
        for (const index of [0, 1]) {
          const placement = treeNode(tree, dashboardNode(1, 'children', index))
          expect(placement.locked).toBe('template')
          expect(placement.children).toEqual([])
        }

        // AND: The drawing is the page a visitor sees: the template is expanded
        // with each placement's own values
        for (const text of ['Open tickets', '42', 'Resolved today', '17']) {
          expect(html).toContain(text)
        }

        // AND: The node map names the template and keeps each placement's own
        // variables, which are all an import may change on it
        expect(mapEntry(map, dashboardNode(1, 'children', 0)).provenance).toEqual({
          kind: 'template',
          name: 'stat-card',
          placement: dashboardNode(1, 'children', 0),
          variables: { label: 'Open tickets', value: '42' },
        })
        expect(mapEntry(map, dashboardNode(1, 'children', 1)).key).toBe('kpi-resolved')
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-007: islands are drawn populated from the synthetic seed, never from the instance tables, and draw their empty state when the seed holds nothing',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: An instance beside the config whose tickets table holds real,
      // recognisable rows, seeded the way an operator seeds one
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, HARBOUR_DESK)
        await mkdir(join(dir, 'seed'), { recursive: true })
        await writeFile(join(dir, 'seed', 'tickets.yaml'), INSTANCE_TICKETS, 'utf-8')
        const dataDir = join(dir, '.sovrium')
        await mkdir(dataDir, { recursive: true })
        const env = {
          DATABASE_URL: `file:${join(dataDir, 'database.db')}`,
          SOVRIUM_DATA_DIR: dataDir,
          AUTH_SECRET: 'spec-auth-secret-at-least-16-chars',
        }
        const seeded = await captureCliCommand('seed', [configPath], { env, cwd: dir })
        expect(seeded.exitCode, `${seeded.stdout}${seeded.stderr}`).toBe(0)

        // WHEN: The bundle is exported with its pages, from the same directory
        // and with the same environment as that instance
        const bundleDir = join(dir, 'design-system')
        const exported = await captureCliCommand(
          'design-system',
          [configPath, '--format', 'bundle', '--pages', '--output', bundleDir],
          { env, cwd: dir }
        )
        expect(exported.exitCode, `${exported.stdout}${exported.stderr}`).toBe(0)

        // THEN: The node map marks the table-bound grid as drawn from the
        // synthetic seed, and the endpoint-bound one as its empty state
        const map = await readNodeMap(bundleDir)
        expect(mapEntry(map, dashboardNode(5)).island).toEqual({ seed: 'synthetic' })
        expect(mapEntry(map, dashboardNode(6)).island).toEqual({ seed: 'empty' })

        // AND: The drawn grid holds rows, and the empty one holds none
        await page.setContent(
          await readFile(join(bundleDir, 'pages', `${DASHBOARD}.page.html`), 'utf-8')
        )
        const seededRows = page.locator(`[data-sovrium-id="${dashboardNode(5)}"] tbody tr`)
        await expect(seededRows.first()).toBeVisible()
        await expect(page.locator(`[data-sovrium-id="${dashboardNode(6)}"] tbody tr`)).toHaveCount(
          0
        )

        // AND: Not one value of the instance's rows is in any file of the bundle
        for (const path of await listFiles(bundleDir)) {
          const text = (await readFile(join(bundleDir, path))).toString('latin1')
          for (const value of ['Harbour crane 7', 'Marlow Tugs', 'MV Kestrel', 'surveyor']) {
            expect(text.includes(value), `${path} carries the instance value "${value}"`).toBe(
              false
            )
          }
        }
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-008: the node map keeps bindings as expressions, data sources, visibility, interactions, path and meta, and never a value',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The support desk exported with its pages
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, HARBOUR_DESK)
        const bundleDir = await expectPagesExport(configPath, dir)

        // WHEN: The node map is read
        const map = await readNodeMap(bundleDir)
        const dashboard = map.pages.find((candidate) => candidate.name === DASHBOARD)

        // THEN: The page keeps its path and meta exactly as the config writes them
        expect(dashboard?.path).toBe('/dashboard')
        expect(dashboard?.meta).toEqual({
          title: 'Harbour desk',
          description: 'Today at the support desk',
        })

        // AND: The bound greeting keeps its expression and the name it reads
        const welcome = mapEntry(map, dashboardNode(4))
        expect(welcome.bindings?.[0]?.property).toBe('content')
        expect(welcome.bindings?.[0]?.expression).toContain('$currentUser.name')
        expect(welcome.bindings?.[0]?.references).toContain('currentUser.name')

        // AND: The title keeps its translation key, the grid its data source,
        // the button its visibility rule and the intro its interactions
        expect(mapEntry(map, dashboardNode(0)).translations).toEqual([
          { property: 'content', key: '$t:dashboard.title' },
        ])
        expect(mapEntry(map, dashboardNode(5)).dataSource).toEqual({ table: 'tickets' })
        expect(mapEntry(map, dashboardNode(2)).visibility).toEqual({ roles: ['admin'] })
        expect(mapEntry(map, dashboardNode(3)).interactions).toEqual({
          entrance: { animation: 'fadeIn' },
        })

        // AND: Every node has a content hash
        for (const entry of dashboard?.nodes ?? []) {
          expect(entry.contentHash).toMatch(/^[0-9a-f]{64}$/)
        }

        // AND: The map holds expressions, never what they resolve to: not the
        // translated title, not anybody's name
        const raw = await readFile(join(bundleDir, 'pages', 'node-map.json'), 'utf-8')
        expect(raw).not.toContain('Support overview')
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-009: two exports of the same config with --pages are byte-identical',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The support desk's config
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, HARBOUR_DESK)

        // WHEN: It is exported with its pages twice
        const first = await expectPagesExport(configPath, dir, 'first')
        const second = await expectPagesExport(configPath, dir, 'second')

        // THEN: The two bundles are the same files with the same bytes,
        // the pages, the node map, the page adapters and the manifest included
        const a = await digestsOf(first)
        const b = await digestsOf(second)
        expect([...a.keys()]).toEqual([...b.keys()])
        expect([...a.keys()].some((path) => path.startsWith('pages/'))).toBe(true)
        for (const [path, digest] of a) {
          expect(b.get(path), `${path} differs between two exports`).toBe(digest)
        }
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-010: a TypeScript config gets a sidecar manifest naming where each page sidecar goes, and a YAML config gets none',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The same app as a TypeScript config, and as a YAML one
      const { dir, cleanup } = await scratch()
      try {
        await mkdir(join(dir, 'ts'), { recursive: true })
        await mkdir(join(dir, 'yaml'), { recursive: true })
        const tsConfig = await writeConfig(join(dir, 'ts'), HARBOUR_DESK, 'ts')
        const yamlConfig = await writeConfig(join(dir, 'yaml'), HARBOUR_DESK, 'yaml')

        // WHEN: Each is exported with its pages
        const tsBundle = await expectPagesExport(tsConfig, join(dir, 'ts'))
        const yamlBundle = await expectPagesExport(yamlConfig, join(dir, 'yaml'))

        // THEN: The TypeScript bundle says, per page, where its sidecar goes; no
        // sidecar exists yet, and every page is declared in the config itself
        const sidecars = decodeOrThrow(pageSidecarsManifestSchema)(
          await readJson(join(tsBundle, 'pages', 'page-sidecars.json'))
        )
        expect(sidecars.pages.map((entry) => entry.page)).toEqual([DASHBOARD, SETTINGS])
        for (const entry of sidecars.pages) {
          expect(entry.sidecar.endsWith(`${entry.page}.page.json`)).toBe(true)
          expect(entry.exists).toBe(false)
          expect(entry.module).toBeUndefined()
        }

        // AND: A YAML config is patched in place by the import and gets none
        expect(await listFiles(yamlBundle)).not.toContain('pages/page-sidecars.json')
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-011: a node key used twice on one page is refused naming both nodes, and the same key on two pages is accepted',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A dashboard where a second paragraph reuses the intro's key
      const { dir, cleanup } = await scratch()
      try {
        const [dashboard, settings] = HARBOUR_DESK.pages
        const duplicated = {
          ...HARBOUR_DESK,
          pages: [
            {
              ...dashboard,
              components: [
                ...dashboard.components,
                { type: 'text', key: 'intro', element: 'p', content: 'Tickets older than a week.' },
              ],
            },
            settings,
          ],
        }
        await mkdir(join(dir, 'duplicated'), { recursive: true })
        const duplicatedPath = await writeConfig(join(dir, 'duplicated'), duplicated)

        // WHEN: It is validated, and exported with its pages
        const validated = await captureCliCommand('validate', [duplicatedPath])
        const exported = await exportBundle(duplicatedPath, dir, { pages: true, name: 'dup' })

        // THEN: Both refuse it, naming the page, the key and the two nodes
        for (const result of [validated, exported.result]) {
          expect(result.exitCode).toBe(1)
          const output = `${result.stdout}${result.stderr}`
          expect(output).toContain(DASHBOARD)
          expect(output).toContain('intro')
          expect(output).toContain('/components/3')
          expect(output).toContain('/components/7')
        }

        // WHEN: The settings page uses the same key instead
        const acrossPages = {
          ...HARBOUR_DESK,
          pages: [
            dashboard,
            {
              ...settings,
              components: [{ type: 'text', key: 'intro', element: 'h1', content: 'Settings' }],
            },
          ],
        }
        await mkdir(join(dir, 'across'), { recursive: true })
        const acrossPath = await writeConfig(join(dir, 'across'), acrossPages)

        // THEN: It is valid: a key is unique within its page only
        const accepted = await captureCliCommand('validate', [acrossPath])
        expect(accepted.exitCode, `${accepted.stdout}${accepted.stderr}`).toBe(0)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    "CLI-DESIGN-SYSTEM-PAGES-EXPORT-012: the components a page passes to a placement's slots are tree nodes of the page, each with its own id, inside the locked placement",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The settings page framed by the desk panel template, its heading
      // in the default slot and its save button in the `actions` slot
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, SLOTTED_DESK)

        // WHEN: The bundle is exported with its pages
        const bundleDir = await expectPagesExport(configPath, dir)
        const tree = await readTree(bundleDir, SETTINGS)
        const map = await readNodeMap(bundleDir)
        const html = await readFile(join(bundleDir, 'pages', `${SETTINGS}.page.html`), 'utf-8')

        // THEN: The placement is still one locked template node
        const panel = treeNode(tree, settingsNode(0))
        expect(panel).toMatchObject({ key: 'settings-panel', locked: 'template' })

        // AND: Its tree children are exactly the page's slotted components, by
        // path id, the default slot first, then each named slot
        const heading = settingsNode(0, 'children', 0)
        const save = settingsNode(0, 'slots', 'actions', 0)
        expect(panel.children.map((child) => child.id)).toEqual([heading, save])

        // AND: Each is a page node a design tool may change, carrying its content
        expect(treeNode(tree, heading)).toMatchObject({ type: 'text', content: 'Settings' })
        expect(treeNode(tree, heading).locked).toBeUndefined()
        expect(treeNode(tree, save)).toMatchObject({ type: 'button', variant: 'default' })
        expect(treeNode(tree, save).locked).toBeUndefined()

        // AND: Each has its own node map entry and content hash
        expect(mapEntry(map, heading).contentHash).toMatch(/^[0-9a-f]{64}$/)
        expect(mapEntry(map, save).contentHash).not.toBe(mapEntry(map, heading).contentHash)

        // AND: The drawing stamps exactly the tree's nodes (the placement and its
        // two slotted nodes, never a node the template draws around them, such
        // as its own "Desk settings" label, which is drawn but carries no id).
        // Compared as sets: the template draws its `actions` slot above its
        // default slot, so the document order is the template's, not the tree's
        expect([...stampedIds(html)].sort()).toEqual(
          flatten(tree.nodes)
            .map((node) => node.id)
            .sort()
        )
        expect(html).toContain('Desk settings')
        expect(stampedIds(html)).toHaveLength(3)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-013: a transparent template placement is still one locked template node, with its provenance and variables in the node map',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The support desk whose stat card is declared transparent
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, {
          ...HARBOUR_DESK,
          components: [{ ...HARBOUR_DESK.components[0], render: 'transparent' }],
        })

        // WHEN: The bundle is exported with its pages
        const bundleDir = await expectPagesExport(configPath, dir)
        const tree = await readTree(bundleDir, DASHBOARD)
        const map = await readNodeMap(bundleDir)
        const html = await readFile(join(bundleDir, 'pages', `${DASHBOARD}.page.html`), 'utf-8')

        // THEN: Each placement is one locked template node, as a named one is
        for (const index of [0, 1]) {
          const placement = treeNode(tree, dashboardNode(1, 'children', index))
          expect(placement.locked).toBe('template')
          expect(placement.children).toEqual([])
        }

        // AND: The node map names the template and keeps the placement's variables
        expect(mapEntry(map, dashboardNode(1, 'children', 0)).provenance).toEqual({
          kind: 'template',
          name: 'stat-card',
          placement: dashboardNode(1, 'children', 0),
          variables: { label: 'Open tickets', value: '42' },
        })

        // AND: The drawing stamps each placement's root, and names no template
        // on the page, as a transparent template draws on a visitor's page
        expect(stampedIds(html)).toContain(dashboardNode(1, 'children', 0))
        expect(html).not.toContain('data-component="stat-card"')
        expect(html).toContain('Open tickets')
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-014: a page closed by an access rule is exported, drawn as the sample admin sees it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The support desk with sign-in, its settings page closed to all
      // but admins
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, SIGNED_IN_DESK)

        // WHEN: The bundle is exported with its pages
        const bundleDir = await expectPagesExport(configPath, dir)

        // THEN: The closed page is drawn with its content, as an admin meets it,
        // never a sign-in redirect or an error page
        const html = await readFile(join(bundleDir, 'pages', `${SETTINGS}.page.html`), 'utf-8')
        expect(html).toContain('Settings')
        expect(html).toContain('Save changes')
        const tree = await readTree(bundleDir, SETTINGS)
        expect([...stampedIds(html)].sort()).toEqual(
          flatten(tree.nodes)
            .map((node) => node.id)
            .sort()
        )

        // AND: The admin-only button of the open page is drawn too, since the
        // sample reader is an admin
        const dashboard = await readFile(
          join(bundleDir, 'pages', `${DASHBOARD}.page.html`),
          'utf-8'
        )
        expect(stampedIds(dashboard)).toContain(dashboardNode(2))
        expect(dashboard).toContain('Export CSV')
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-015: a code block is stamped with its node id like every other node of the page',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The support desk whose dashboard ends on the command that starts it
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, {
          ...SIGNED_IN_DESK,
          pages: [SIGNED_IN_DESK.pages[0], HARBOUR_DESK.pages[1]],
        })

        // WHEN: The bundle is exported with its pages
        const bundleDir = await expectPagesExport(configPath, dir)
        const tree = await readTree(bundleDir, DASHBOARD)
        const html = await readFile(join(bundleDir, 'pages', `${DASHBOARD}.page.html`), 'utf-8')

        // THEN: The code block is a node of the tree
        expect(treeNode(tree, dashboardNode(7)).type).toBe('code')

        // AND: Its drawing carries its id, on the element holding the command
        // (read as text: the highlighter splits the command into token spans)
        expect(stampedIds(html)).toContain(dashboardNode(7))
        const stamped = html.slice(html.indexOf(`data-sovrium-id="${dashboardNode(7)}"`))
        expect(stamped.replaceAll(/<[^>]*>/g, '')).toContain(START_COMMAND)

        // AND: The drawing stamps exactly the tree's nodes, the code block included
        expect([...stampedIds(html)].sort()).toEqual(
          flatten(tree.nodes)
            .map((node) => node.id)
            .sort()
        )
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-016: every component type the kit draws is stamped on every node of its tree, a page per type',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: One page per component type the kit draws, holding that type's
      // kit specimen, every type the kit draws included, layout ones such as
      // grid and spacer too
      const { dir, cleanup } = await scratch()
      try {
        const plainPath = await writeConfig(dir, HARBOUR_DESK)
        const plain = await exportBundle(plainPath, dir, { pages: false, name: 'kit' })
        expect(plain.result.exitCode).toBe(0)
        const manifest = (await readJson(join(plain.bundleDir, 'components', 'manifest.json'))) as {
          readonly types: readonly { readonly type: string; readonly renders: boolean }[]
        }
        const types = manifest.types
          .filter((entry) => entry.renders)
          .map((entry) => entry.type)
          .filter((type) => kitSpecimenComponent(type) !== undefined)
        expect(types.length).toBeGreaterThan(80)
        expect(types).toEqual(expect.arrayContaining(['code', 'grid', 'spacer']))
        await mkdir(join(dir, 'sweep'), { recursive: true })
        const sweepPath = await writeConfig(join(dir, 'sweep'), {
          name: 'specimen-sweep',
          pages: types.map((type) => ({
            name: `kit-${type}`,
            path: `/kit-${type}`,
            components: [kitSpecimenComponent(type)],
          })),
        })

        // WHEN: The bundle is exported with its pages
        const bundleDir = await expectPagesExport(sweepPath, join(dir, 'sweep'))

        // THEN: Each page stamps exactly its tree's nodes, so no type is drawn
        // with a node a design tool cannot tie back
        const unstamped = await Promise.all(
          types.map(async (type) => {
            const page = `kit-${type}`
            const tree = await readTree(bundleDir, page)
            const html = await readFile(join(bundleDir, 'pages', `${page}.page.html`), 'utf-8')
            const stamped = new Set(stampedIds(html))
            return flatten(tree.nodes)
              .map((node) => node.id)
              .filter((id) => !stamped.has(id))
          })
        )
        expect(unstamped.flat(), 'tree nodes drawn without their data-sovrium-id').toEqual([])
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-017: the operator console exports every one of its pages, the routed ones drawn at a sample address',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: The console's own config, a TypeScript app with routed pages
      // (`/records/:table`, `/agents/:agent`, …) and pages closed to admins
      const { dir, cleanup } = await scratch()
      try {
        const consoleConfig = join(process.cwd(), 'src', 'admin', 'app.ts')

        // WHEN: Its bundle is exported with its pages
        const { bundleDir, result } = await exportBundle(consoleConfig, dir, { pages: true })

        // THEN: It succeeds, with no page left out
        expect(result.exitCode, `${result.stdout}${result.stderr}`).toBe(0)
        const map = await readNodeMap(bundleDir)
        expect(map.pages.length).toBeGreaterThan(30)
        const files = await listFiles(join(bundleDir, 'pages'))
        for (const page of map.pages) {
          expect(files, `${page.name} is not drawn`).toContain(`${page.name}.page.html`)
        }

        // AND: The routed grid page is drawn, its tree stamped
        const grid = 'dashboard-data-tables-table'
        const html = await readFile(join(bundleDir, 'pages', `${grid}.page.html`), 'utf-8')
        expect(stampedIds(html).length).toBeGreaterThan(0)

        // AND: Every node of every page's tree is stamped on its drawing — a
        // node shown to some readers only, an unopened tab panel, a closed
        // dialog's form and an invitation's accept form included — so none is
        // read back from a design tool as deleted
        expect(await unstampedNodes(bundleDir, map), 'tree nodes drawn without their id').toEqual(
          []
        )
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-018: two exports of the operator console are byte-identical file for file, whatever clock the environment sets',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: The console's own config, whose analytics pages read a time window
      const { dir, cleanup } = await scratch()
      try {
        const consoleConfig = join(process.cwd(), 'src', 'admin', 'app.ts')
        const exportInto = async (name: string, env?: Record<string, string>) => {
          const bundleDir = join(dir, name)
          const result = await captureCliCommand(
            'design-system',
            [consoleConfig, '--format', 'bundle', '--pages', '--output', bundleDir],
            { timeout: 120_000, ...(env === undefined ? {} : { env }) }
          )
          expect(result.exitCode, `${result.stdout}${result.stderr}`).toBe(0)
          return digestsOf(bundleDir)
        }

        // WHEN: It is exported once with no clock set, and once with the
        // development clock set to an instant years away
        const first = await exportInto('first')
        const second = await exportInto('second', {
          SOVRIUM_DEV_CLOCK: '2031-03-14T09:30:00.000Z',
        })

        // THEN: The two bundles hold the same files with the same bytes
        expect([...second.keys()]).toEqual([...first.keys()])
        const differing = [...first].flatMap(([path, digest]) =>
          second.get(path) === digest ? [] : [path]
        )
        expect(differing, 'files whose bytes differ between the two exports').toEqual([])
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-019: a tabs node is drawn as a tab list whose every tab names the panel it controls, the hidden panels included',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: The ticket queue, whose `views` tabs show `open` and hide `closed`
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, QUEUE_DESK)

        // WHEN: The bundle is exported with its pages
        const bundleDir = await expectPagesExport(configPath, dir)
        const drawings = [
          join(bundleDir, 'pages', `${QUEUE}.page.html`),
          await canvasBoardOf(bundleDir, QUEUE),
        ]

        for (const drawing of drawings) {
          await page.setContent(await readFile(drawing, 'utf-8'))
          const tabs = page.locator(`[data-sovrium-id="${queueNode(3)}"]`)

          // THEN: The labels are tabs of one tab list, the shown one selected
          await expect(tabs.getByRole('tablist'), drawing).toHaveCount(1)
          const tabList = tabs.getByRole('tablist')
          await expect(tabList.getByRole('tab')).toHaveText(['Open', 'Closed'])
          await expect(tabList.getByRole('tab', { name: 'Open' })).toHaveAttribute(
            'aria-selected',
            'true'
          )

          // AND: Each tab names, by id, the panel holding that tab's content,
          // which carries the panel's own id, the hidden one too
          for (const [label, panelId, text] of [
            ['Open', 'open', 'Every ticket still waiting on an agent.'],
            ['Closed', 'closed', 'Every ticket solved this week.'],
          ] as const) {
            const controls = await tabList
              .getByRole('tab', { name: label })
              .evaluate((tab) => tab.getAttribute('aria-controls'))
            expect(controls, `${label} names no panel in ${drawing}`).not.toBeNull()
            const panel = tabs.locator(`[id="${controls}"]`)
            await expect(panel).toHaveAttribute('role', 'tabpanel')
            await expect(panel).toHaveAttribute('data-tab-panel-id', panelId)
            await expect(panel).toContainText(text)
          }
          await expect(tabs.locator('[data-tab-panel-id="closed"]')).toBeHidden()
        }
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-020: a table bound to a declared table draws a column per field when it names none, and a routed grid is drawn at a declared table',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: The ticket queue's `all-tickets` table, which names no columns,
      // and the routed records grid, which reads the table its address names
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, QUEUE_DESK)

        // WHEN: The bundle is exported with its pages
        const bundleDir = await expectPagesExport(configPath, dir)
        const map = await readNodeMap(bundleDir)
        const fields = QUEUE_DESK.tables[0].fields.map((field) => field.name)

        // THEN: The table is drawn with a heading per field of the table, in
        // the table's order, and rows from the synthetic seed
        await page.setContent(
          await readFile(join(bundleDir, 'pages', `${QUEUE}.page.html`), 'utf-8')
        )
        const table = page.locator(`[data-sovrium-id="${queueNode(0)}"]`)
        const headings = (await table.locator('thead th').allTextContents()).map((text) =>
          text.trim().toLowerCase()
        )
        expect(headings).toEqual(fields)
        expect(await table.locator('tbody tr').count()).toBeGreaterThan(0)

        // AND: The routed grid is drawn at a declared table, with the same
        // columns and rows from the seed
        expect(mapEntry(map, `${RECORDS}:/components/0`).island).toEqual({ seed: 'synthetic' })
        await page.setContent(
          await readFile(join(bundleDir, 'pages', `${RECORDS}.page.html`), 'utf-8')
        )
        const grid = page.locator(`[data-sovrium-id="${RECORDS}:/components/0"]`)
        expect(
          (await grid.locator('thead th').allTextContents()).map((text) =>
            text.trim().toLowerCase()
          )
        ).toEqual(fields)
        expect(await grid.locator('tbody tr').count()).toBeGreaterThan(0)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-021: a list and a kanban bound to a declared table are drawn from the synthetic seed, the rows the table draws',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: The ticket queue's table, list and status board, all bound to
      // `tickets`
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, QUEUE_DESK)

        // WHEN: The bundle is exported with its pages
        const bundleDir = await expectPagesExport(configPath, dir)
        const map = await readNodeMap(bundleDir)

        // THEN: The node map records both as drawn from the seed
        expect(mapEntry(map, queueNode(1)).island).toEqual({ seed: 'synthetic' })
        expect(mapEntry(map, queueNode(2)).island).toEqual({ seed: 'synthetic' })

        // AND: The list shows each seeded title, and the board holds a card for
        // each, none of the three drawn as a loading skeleton
        await page.setContent(
          await readFile(join(bundleDir, 'pages', `${QUEUE}.page.html`), 'utf-8')
        )
        const titles = (
          await page
            .locator(`[data-sovrium-id="${queueNode(0)}"] tbody tr td:first-child`)
            .allTextContents()
        ).map((text) => text.trim())
        expect(titles.length).toBeGreaterThan(0)
        for (const node of [queueNode(1), queueNode(2)]) {
          const island = page.locator(`[data-sovrium-id="${node}"]`)
          for (const title of titles) await expect(island, node).toContainText(title)
          await expect(island.locator(LOADING_MARKERS), node).toHaveCount(0)
        }
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-022: no data island of the operator console is drawn as a loading skeleton: each is drawn from the seed or as its empty state',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      test.setTimeout(240_000)
      // GIVEN: The console's own config, whose KPI cards, charts, lists,
      // galleries and grids read system endpoints the seed can or cannot type
      const { dir, cleanup } = await scratch()
      try {
        const consoleConfig = join(process.cwd(), 'src', 'admin', 'app.ts')

        // WHEN: Its bundle is exported with its pages
        const { bundleDir, result } = await exportBundle(consoleConfig, dir, { pages: true })
        expect(result.exitCode, `${result.stdout}${result.stderr}`).toBe(0)
        const map = await readNodeMap(bundleDir)

        // THEN: No island reading a data source, on any page, is drawn loading:
        // those inside a template are counted too, since they are drawn as well
        const loading: string[] = []
        for (const entry of map.pages) {
          // One page at a time: the browser page holds one drawing
          await page.setContent(
            await readFile(join(bundleDir, 'pages', `${entry.name}.page.html`), 'utf-8')
          )
          const found = await page.evaluate((markers) => {
            const islands = [...document.querySelectorAll('[data-island][data-island-props]')]
            return islands
              .filter((island) =>
                island.getAttribute('data-island-props')?.includes('"dataSource"')
              )
              .filter((island) => island.querySelector(markers) !== null)
              .map((island) => {
                const node = island.closest('[data-sovrium-id]')?.getAttribute('data-sovrium-id')
                return `${node ?? '?'} (${island.getAttribute('data-island') ?? '?'})`
              })
          }, LOADING_MARKERS)
          loading.push(...found)
        }
        expect(loading, 'data islands drawn as their loading skeleton').toEqual([])
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-023: a face self-hosted through typeScale.families url is carried with its files into the page drawings and the canvas, and Geist is left out when no rule uses it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The support desk whose sans and mono faces are both served by
      // the brand's own stylesheet in public/, which loads two face files
      const { dir, cleanup } = await scratch()
      try {
        await writeBrandFaces(dir)
        const configPath = await writeConfig(dir, BRANDED_DESK)

        // WHEN: The bundle is exported with its pages
        const bundleDir = await expectPagesExport(configPath, dir)

        // THEN: The page drawings' stylesheet and the canvas's stylesheet each
        // declare both brand faces, pointing at files inside the bundle that
        // hold the brand's own bytes, so every board renders in the brand face
        // on a machine that has never installed it
        for (const stylesheet of ['pages/pages.css', 'adapters/claude-design/canvas/pages.css']) {
          await expectCarriedFace(bundleDir, stylesheet, 'Harbour Sans', BRAND_SANS_BYTES)
          await expectCarriedFace(bundleDir, stylesheet, 'Harbour Mono', BRAND_MONO_BYTES)
        }

        // AND: The Claude Design project carries the face files too
        const projectFonts = (await listFiles(bundleDir)).filter((path) =>
          path.startsWith('adapters/claude-design/project/fonts/')
        )
        const projectBytes = await Promise.all(
          projectFonts.map((path) => readFile(join(bundleDir, path), 'utf-8'))
        )
        expect(projectBytes).toContain(BRAND_SANS_BYTES)
        expect(projectBytes).toContain(BRAND_MONO_BYTES)

        // AND: No rule uses Geist, so no Geist file is shipped and no stylesheet
        // declares a Geist face: the bundle carries the faces the app draws, not the
        // platform's
        const files = await listFiles(bundleDir)
        expect(files.filter((path) => /geist/i.test(path))).toEqual([])
        for (const stylesheet of ['pages/pages.css', 'adapters/claude-design/canvas/pages.css']) {
          expect(
            faceSources(await readFile(join(bundleDir, stylesheet), 'utf-8'), 'Geist')
          ).toEqual([])
        }
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-024: an image whose src names a file in public/ is drawn with a src that resolves inside the bundle, each colour-mode variant to its own file, and two exports stay byte-identical',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The desk's masthead, its mark drawn once per colour mode from
      // two files in public/brand/
      const { dir, cleanup } = await scratch()
      try {
        await writeMarks(dir)
        const configPath = await writeConfig(dir, MARKED_DESK)

        // WHEN: The bundle is exported with its pages, twice
        const bundleDir = await expectPagesExport(configPath, dir, 'first')
        const again = await expectPagesExport(configPath, dir, 'second')

        const drawings = [
          `pages/${MASTHEAD}.page.html`,
          posix.relative(bundleDir, await canvasBoardOf(bundleDir, MASTHEAD)),
        ]
        const marks = [
          { id: `${MASTHEAD}:/components/0`, svg: MARK_LIGHT_SVG },
          { id: `${MASTHEAD}:/components/1`, svg: MARK_DARK_SVG },
        ]
        for (const drawing of drawings) {
          const html = await readFile(join(bundleDir, drawing), 'utf-8')
          for (const mark of marks) {
            // THEN: Each drawn mark has a src, and it resolves inside the
            // bundle to the very file public/ serves, so the board shows the
            // logo rather than a broken image
            const src = drawnImageSrc(html, mark.id)
            expect(src, `${drawing}: ${mark.id} is drawn with no src`).toBeDefined()
            const resolved = resolveInBundle(drawing, src as string)
            expect(
              resolved,
              `${drawing}: ${mark.id} points at ${src}, outside the bundle`
            ).toBeDefined()
            expect(
              await readFile(join(bundleDir, resolved as string), 'utf-8'),
              `${drawing}: ${mark.id}`
            ).toBe(mark.svg)
          }
        }

        // AND: The canvas is self-contained: the files its boards show live
        // under the canvas directory a designer uploads
        const board = drawings[1] as string
        const boardHtml = await readFile(join(bundleDir, board), 'utf-8')
        for (const mark of marks) {
          expect(
            resolveInBundle(board, drawnImageSrc(boardHtml, mark.id) ?? '') ?? '',
            mark.id
          ).toMatch(/^adapters\/claude-design\/canvas\//)
        }

        // AND: The two exports are the same bundle, file for file
        expect(await digestsOf(again)).toEqual(await digestsOf(bundleDir))
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-025: the Figma and Penpot page adapters each carry the file a public/ image names',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The desk's masthead, its two marks in public/brand/
      const { dir, cleanup } = await scratch()
      try {
        await writeMarks(dir)
        const configPath = await writeConfig(dir, MARKED_DESK)

        // WHEN: The bundle is exported with its pages
        const bundleDir = await expectPagesExport(configPath, dir)
        const files = await listFiles(bundleDir)

        // THEN: The Figma adapter's directory holds both marks' bytes, so the
        // plugin can place the image the page draws
        const figmaBytes = await Promise.all(
          files
            .filter((path) => path.startsWith('adapters/figma/'))
            .map((path) => readFile(join(bundleDir, path), 'utf-8'))
        )
        expect(figmaBytes).toContain(MARK_LIGHT_SVG)
        expect(figmaBytes).toContain(MARK_DARK_SVG)

        // AND: The Penpot file holds both marks' bytes among its entries
        const penpot = files.find((path) => path.endsWith('.penpot'))
        expect(penpot, 'the bundle holds no Penpot file').toBeDefined()
        const entries = readZip(new Uint8Array(await readFile(join(bundleDir, penpot as string))))
        const penpotBytes = [...entries.values()].map((bytes) => new TextDecoder().decode(bytes))
        expect(penpotBytes).toContain(MARK_LIGHT_SVG)
        expect(penpotBytes).toContain(MARK_DARK_SVG)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-026: an image whose src is an https URL is drawn with that src as written, and nothing is fetched into the bundle',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A masthead whose hero image is hosted by the harbour authority
      const remote = 'https://images.harbour-authority.example/berths/hero.avif'
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, {
          name: 'harbour-desk',
          pages: [
            {
              name: MASTHEAD,
              path: '/',
              components: [
                {
                  type: 'image',
                  key: 'hero',
                  props: { src: remote, alt: 'Berth 12 at dawn', width: 640, height: 320 },
                },
              ],
            },
          ],
        })

        // WHEN: The bundle is exported with its pages
        const bundleDir = await expectPagesExport(configPath, dir)

        // THEN: The page drawing and the canvas board both draw the image at
        // the address the config names, untouched
        const id = `${MASTHEAD}:/components/0`
        const html = await readFile(join(bundleDir, 'pages', `${MASTHEAD}.page.html`), 'utf-8')
        expect(drawnImageSrc(html, id)).toBe(remote)
        const board = await readFile(await canvasBoardOf(bundleDir, MASTHEAD), 'utf-8')
        expect(drawnImageSrc(board, id)).toBe(remote)

        // AND: No file of the bundle is named after the remote image: an
        // export is offline and fetches nothing
        expect((await listFiles(bundleDir)).filter((path) => path.includes('hero.avif'))).toEqual(
          []
        )
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-027: an image whose src names no file in public/ is reported by page and node, and the rest of the bundle is written',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The masthead with only its light mark in public/: the dark
      // mark's file was deleted
      const { dir, cleanup } = await scratch()
      try {
        await mkdir(join(dir, 'public', 'brand'), { recursive: true })
        await writeFile(join(dir, 'public', 'brand', 'mark-light.svg'), MARK_LIGHT_SVG, 'utf-8')
        const configPath = await writeConfig(dir, MARKED_DESK)

        // WHEN: The bundle is exported with its pages
        const { bundleDir, result } = await exportBundle(configPath, dir, { pages: true })

        // THEN: The export succeeds, and its output names the missing file
        // with the page and the node that draws it, so the author can fix the
        // one reference
        expect(result.exitCode, outputOf(result)).toBe(0)
        const output = outputOf(result)
        const line = output.split('\n').find((candidate) => candidate.includes('mark-dark.svg'))
        expect(line, `the output does not name the missing file:\n${output}`).toBeDefined()
        expect(line).toContain(MASTHEAD)
        expect(line).toMatch(/mark-dark|\/components\/1/)

        // AND: The light mark is still carried and the page still drawn: one
        // missing file does not cost the rest of the bundle
        const html = await readFile(join(bundleDir, 'pages', `${MASTHEAD}.page.html`), 'utf-8')
        const drawing = `pages/${MASTHEAD}.page.html`
        const light = resolveInBundle(
          drawing,
          drawnImageSrc(html, `${MASTHEAD}:/components/0`) ?? ''
        )
        expect(light, 'the light mark is not carried').toBeDefined()
        expect(await readFile(join(bundleDir, light as string), 'utf-8')).toBe(MARK_LIGHT_SVG)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-028: a form placed with headingLevel draws its title at that level and leaves every prop the renderer consumes off the form element, as the production render does',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(150_000)
      // GIVEN: A notes app whose home page embeds the new-note form with its
      // title demoted to h3
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, {
          name: 'harbour-notes',
          tables: [
            {
              id: 1,
              name: 'notes',
              fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          forms: [
            {
              id: 1,
              name: 'new-note',
              title: 'New note',
              access: { require: 'all' },
              submitTo: { table: 'notes' },
              onSuccess: { type: 'redirect', url: '/thanks' },
              fields: [{ kind: 'table-field', column: 'title', required: true, label: 'Title' }],
            },
          ],
          pages: [
            {
              name: 'home',
              path: '/',
              components: [{ type: 'form', formRef: 'new-note', props: { headingLevel: 'h3' } }],
            },
            { name: 'thanks', path: '/thanks', components: [{ type: 'text', content: 'Thanks' }] },
          ],
        })

        // WHEN: The bundle is exported with its pages
        const { bundleDir, result } = await exportBundle(configPath, dir, { pages: true })
        expect(result.exitCode, outputOf(result)).toBe(0)

        // THEN: The export prints no React warning about an unknown DOM prop
        expect(outputOf(result)).not.toContain('React does not recognize')

        // AND: The same page built as the static site a visitor loads is the
        // oracle for what the form element carries
        const outputDir = join(dir, 'dist')
        const build = await captureCliCommand('build', [configPath], {
          env: { SOVRIUM_OUTPUT_DIR: outputDir, SOVRIUM_DATA_DIR: join(dir, '.sovrium') },
          cwd: dir,
          timeout: 110_000,
        })
        expect(build.exitCode, outputOf(build)).toBe(0)
        const production = await readFile(join(outputDir, 'index.html'), 'utf-8')
        const attributesOf = (tag: string): readonly string[] =>
          [
            ...tag
              .replaceAll(/"[^"]*"|'[^']*'/g, '""')
              .matchAll(/\s([A-Za-z_:][-\w:.]*)(?==|\s|\/?>)/g),
          ].map((match) => (match[1] ?? '').toLowerCase())
        const productionForm = /<form\b[^>]*>/.exec(production)?.[0]
        expect(productionForm, 'the production page draws no form').toBeDefined()
        // The production title is drawn at the level asked: the control
        expect(production).toMatch(/<h3\b[^>]*>\s*New note\s*<\/h3>/)
        const allowed = new Set([
          ...attributesOf(productionForm as string),
          // The export's own stamps, which the production render never carries
          'data-sovrium-id',
          'data-kit',
          'data-component-type',
          'data-slot',
        ])

        const board = await canvasBoardOf(bundleDir, 'home')
        for (const drawing of [join(bundleDir, 'pages', 'home.page.html'), board]) {
          const html = await readFile(drawing, 'utf-8')

          // THEN: No element of the drawing carries a headinglevel attribute,
          // in any case
          expect(html, drawing).not.toMatch(/\sheadinglevel=/i)

          // AND: The form's title is drawn at the level asked
          expect(html, drawing).toMatch(/<h3\b[^>]*>\s*New note\s*<\/h3>/)

          // AND: The form element carries only what the production form does,
          // plus the export's stamps: no prop the renderer consumed leaks onto it
          const form = /<form\b[^>]*>/.exec(html)?.[0]
          expect(form, `${drawing} draws no form`).toBeDefined()
          const leaked = attributesOf(form as string).filter((name) => !allowed.has(name))
          expect(leaked, `${drawing}: attributes the production form does not carry`).toEqual([])
        }
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-029: each Claude Design board is as tall as its page is drawn at the board width, within one 8 px row, in its frame and its preview, and two exports stay byte-identical',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: A quarterly brief of three 600 px bands under its heading, and
      // a desk index holding a single line
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, {
          name: 'harbour-desk',
          pages: [
            {
              name: 'brief',
              path: '/',
              components: [
                { type: 'text', element: 'h1', content: 'Quarterly brief' },
                band(0),
                band(1),
                band(2),
              ],
            },
            {
              name: 'index',
              path: '/index',
              components: [{ type: 'text', element: 'p', content: 'Three desks are open today.' }],
            },
          ],
        })

        // WHEN: The bundle is exported with its pages, twice
        const bundleDir = await expectPagesExport(configPath, dir, 'first')
        const again = await expectPagesExport(configPath, dir, 'second')
        const canvasDir = join(bundleDir, 'adapters', 'claude-design', 'canvas')
        const index = (await readJson(join(canvasDir, 'canvas.json'))) as {
          readonly boards: Readonly<
            Record<string, { readonly page: string; readonly w: number; readonly h: number }>
          >
        }

        for (const [file, board] of Object.entries(index.boards)) {
          // THEN: Drawn at the board's width, the page is as tall as the board
          await page.setViewportSize({ width: board.w, height: 720 })
          await page.goto(`file://${join(canvasDir, file)}`)
          const drawn = await page.evaluate(() =>
            Math.ceil(document.body.getBoundingClientRect().height)
          )
          expect(
            Math.abs(board.h - drawn),
            `${file}: board h ${board.h}, drawn ${drawn}`
          ).toBeLessThanOrEqual(8)

          // AND: The board's preview size says the same height
          const html = await readFile(join(canvasDir, file), 'utf-8')
          const props = /data-props='([^']*)'/.exec(html)?.[1]
          expect(props, `${file} carries no preview props`).toBeDefined()
          const preview = (
            JSON.parse(props as string) as {
              readonly $preview: { readonly width: number; readonly height: number }
            }
          ).$preview
          expect(preview).toEqual({ width: board.w, height: board.h })
        }

        // AND: The two exports are the same bundle, file for file
        expect(await digestsOf(again)).toEqual(await digestsOf(bundleDir))
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-030: a page drawn taller than 8000 px is named with its height, and either split across boards that cover it or capped with a canvas note saying what is cut',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: A berth ledger of twelve 800 px sections, taller than the
      // canvas type's 8000 px board cap
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, {
          name: 'harbour-desk',
          pages: [
            {
              name: 'ledger',
              path: '/',
              components: [
                { type: 'text', element: 'h1', content: 'Berth ledger' },
                ...Array.from({ length: 12 }, (_, index) => ({
                  type: 'container',
                  key: `berth-${index + 1}`,
                  props: { className: 'h-[800px]' },
                  children: [{ type: 'text', element: 'p', content: `Berth ${index + 1}` }],
                })),
              ],
            },
          ],
        })

        // WHEN: The bundle is exported with its pages
        const { bundleDir, result } = await exportBundle(configPath, dir, { pages: true })
        expect(result.exitCode, outputOf(result)).toBe(0)
        const canvasDir = join(bundleDir, 'adapters', 'claude-design', 'canvas')
        const index = (await readJson(join(canvasDir, 'canvas.json'))) as {
          readonly boards: Readonly<
            Record<string, { readonly page: string; readonly w: number; readonly h: number }>
          >
          readonly notes: unknown
        }
        const boards = Object.entries(index.boards).filter(([file]) => file.startsWith('ledger/'))
        expect(boards.length, 'the ledger has no board').toBeGreaterThan(0)

        // The ledger as drawn whole, the measure every branch is held to
        const width = (boards[0] as [string, { readonly w: number }])[1].w
        await page.setViewportSize({ width, height: 720 })
        await page.goto(`file://${join(bundleDir, 'pages', 'ledger.page.html')}`)
        const drawn = await page.evaluate(() =>
          Math.ceil(document.body.getBoundingClientRect().height)
        )
        expect(drawn, 'the control: the ledger is drawn over the cap').toBeGreaterThan(8000)

        // THEN: The export names the page and its drawn height
        const line = outputOf(result)
          .split('\n')
          .find((candidate) => candidate.includes('ledger') && /\d{4,}/.test(candidate))
        expect(line, `the output does not name the tall page:\n${outputOf(result)}`).toBeDefined()
        const named = [...(line as string).matchAll(/\d{4,}/g)].map((match) => Number(match[0]))
        expect(
          named.some((height) => Math.abs(height - drawn) <= 8),
          `${line} names no height near ${drawn}`
        ).toBe(true)

        // AND: Either the page is split across boards, none over the cap, that
        // together cover its height, or its one board is capped and the canvas
        // carries a note naming the page
        for (const [file, board] of boards) {
          expect(board.h, file).toBeLessThanOrEqual(8000)
        }
        if (boards.length > 1) {
          const covered = boards.reduce((sum, [, board]) => sum + board.h, 0)
          expect(covered).toBeGreaterThanOrEqual(drawn - 8)
        } else {
          expect((boards[0] as [string, { readonly h: number }])[1].h).toBe(8000)
          expect(JSON.stringify(index.notes)).toContain('ledger')
        }
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-031: a page that answers the sample admin with a redirect is skipped and named with the address it sends to, and every other page is written',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An app whose arrival page is its auth landing path: a signed-in
      // session is sent on to its role's default landing, so the page draws
      // nothing of its own
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, {
          name: 'harbour-desk',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
            landingPath: '/arrivee',
            roles: [{ name: 'admin', defaultLanding: '/home' }],
          },
          pages: [
            {
              name: 'home',
              path: '/home',
              components: [{ type: 'text', element: 'h1', content: 'Harbour desk' }],
            },
            {
              name: 'arrivee',
              path: '/arrivee',
              access: { require: 'authenticated', redirectTo: '/login' },
              components: [],
            },
          ],
        })

        // WHEN: The bundle is exported with its pages
        const { bundleDir, result } = await exportBundle(configPath, dir, { pages: true })

        // THEN: The export succeeds rather than writing nothing
        expect(result.exitCode, outputOf(result)).toBe(0)

        // AND: The home page is drawn and mapped
        const files = await listFiles(bundleDir)
        expect(files).toContain('pages/home.page.html')
        expect(files).toContain('pages/home.tree.json')
        expect((await readNodeMap(bundleDir)).pages.map((entry) => entry.name)).toEqual(['home'])

        // AND: The arrival page has no drawing, no tree and no board
        expect(files.filter((path) => /arrivee/i.test(path))).toEqual([])

        // AND: The output names the skipped page and where it redirects
        const line = outputOf(result)
          .split('\n')
          .find((candidate) => candidate.includes('arrivee'))
        expect(
          line,
          `the output does not name the skipped page:\n${outputOf(result)}`
        ).toBeDefined()
        expect(line).toContain('/home')

        // AND: It names the reader the page was drawn for as every other
        // export message does: the sample administrator
        expect(line).toContain('the sample administrator')
      } finally {
        await cleanup()
      }
    }
  )
  // ============================================================================
  // The page export draws what the app would show: drawn from a seed folder
  // the author names (--seed), one board per declared state (--state), a
  // clickable prototype on the Claude Design adapter (--prototype), the design
  // system's own components mounted on the boards, and a stateful prototype
  // whose changes carry across pages (--prototype=app).
  // ============================================================================

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-032: with --seed, islands bound to a table the folder covers are drawn from its records, computed fields computed from them, and a table it does not cover keeps the synthetic seed, the node map naming the source of each',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(150_000)
      // GIVEN: The harbour console and the seed folder a designer is handed:
      // three vessels, the first with two incidents, and no berth
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, HARBOUR_CONSOLE)
        await writeSeedFolder(dir, HARBOUR_SEED)

        // WHEN: The bundle is exported with its pages, drawn from that folder
        const { bundleDir, result } = await exportBundle(configPath, dir, {
          pages: true,
          extra: ['--seed', join(dir, 'seed'), '--now', HARBOUR_NOW],
        })
        expect(result.exitCode, outputOf(result)).toBe(0)

        await test.step('the fleet grid shows the seeded vessels, on its page and on its board', async () => {
          // THEN: The fleet grid shows the seeded vessels, on its page and on its board
          const page = await readFile(join(bundleDir, 'pages', 'fleet.page.html'), 'utf-8')
          const board = await defaultBoardOf(bundleDir, 'fleet')
          const gridId = treeNodeByKey(await readTree(bundleDir, 'fleet'), 'all-vessels').id
          for (const drawing of [page, board.html]) {
            for (const vessel of SEEDED_VESSELS) expect(shownText(drawing)).toContain(vessel)
            // The vessel grid holds no sample row; the berths, in no seed file, keep theirs
            const at = drawing.indexOf(`data-sovrium-id="${gridId}"`)
            expect(at, 'the vessel grid is not drawn').toBeGreaterThan(-1)
            const grid = drawing.slice(at, drawing.indexOf('</table>', at))
            expect(shownText(grid)).not.toContain('Sample name')
          }
        })

        await test.step('the node map says where each island was drawn from', async () => {
          // THEN: The node map says where each island was drawn from
          const map = await readNodeMap(bundleDir)
          const islands = Object.fromEntries(
            map.pages
              .flatMap((page) => page.nodes)
              .filter((node) => node.key !== undefined && node.island !== undefined)
              .map((node) => [node.key, node.island])
          )
          expect(islands['all-vessels']).toEqual({ seed: 'file', dir: 'seed' })
          // The berths table is in no seed file: it keeps the synthetic seed
          expect(islands['berth-list']).toEqual({ seed: 'synthetic' })
        })

        await test.step('a count is computed from the seeded links, never drawn as a specimen', async () => {
          // THEN: A count is computed from the seeded links, never drawn as a specimen
          // Kestrel Dawn, the first seeded vessel, has two incidents linked to it
          const vessel = shownText((await defaultBoardOf(bundleDir, 'vessel')).html)
          expect(vessel).toContain('Kestrel Dawn')
          expect(vessel).toMatch(/Open incidents\s*2\b/)
        })
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-033: a seed folder is read only when --seed names it, never from beside the config, and never an instance: an operator database beside the config reaches no file of the bundle with or without --seed',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: The harbour console with its operator instance beside it,
      // seeded from the operator's own folder with real-looking incidents
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, HARBOUR_CONSOLE)
        await writeSeedFolder(
          dir,
          {
            'vessels.yaml': `records:
  - key: real
    fields:
      name: MV Grey Heron
      call_sign: GHN-404
      status: Escalated to Marlow Tugs
`,
          },
          'seed'
        )
        const dataDir = join(dir, '.sovrium')
        await mkdir(dataDir, { recursive: true })
        const env = {
          DATABASE_URL: `file:${join(dataDir, 'database.db')}`,
          SOVRIUM_DATA_DIR: dataDir,
          AUTH_SECRET: 'spec-auth-secret-at-least-16-chars',
        }
        const seeded = await captureCliCommand('seed', [configPath], { env, cwd: dir })
        expect(seeded.exitCode, outputOf(seeded)).toBe(0)
        // AND: The designer's own folder, under another name
        await writeSeedFolder(dir, HARBOUR_SEED, 'design-seed')

        // WHEN: The bundle is exported without and then with the designer's folder
        const leaks = async (bundleDir: string, values: readonly string[]) =>
          (
            await Promise.all(
              (await listFiles(bundleDir)).map(async (path) => {
                const text = (await readFile(join(bundleDir, path))).toString('latin1')
                return values
                  .filter((value) => text.includes(value))
                  .map((value) => `${path}: ${value}`)
              })
            )
          ).flat()

        await test.step('without --seed, nothing seeded is drawn, the folder named seed/ included', async () => {
          // THEN: Without --seed, nothing seeded is drawn, the folder named seed/ included
          const bundleDir = join(dir, 'plain')
          const exported = await captureCliCommand(
            'design-system',
            [configPath, '--format', 'bundle', '--pages', '--output', bundleDir],
            { env, cwd: dir }
          )
          expect(exported.exitCode, outputOf(exported)).toBe(0)
          expect(await leaks(bundleDir, ['Grey Heron', 'GHN-404', ...SEEDED_VESSELS])).toEqual([])
        })

        await test.step('with --seed, the named folder is drawn and the instance still is not', async () => {
          // THEN: With --seed, the named folder is drawn and the instance still is not
          const bundleDir = join(dir, 'seeded')
          const exported = await captureCliCommand(
            'design-system',
            [
              configPath,
              '--format',
              'bundle',
              '--pages',
              '--seed',
              join(dir, 'design-seed'),
              '--now',
              HARBOUR_NOW,
              '--output',
              bundleDir,
            ],
            { env, cwd: dir }
          )
          expect(exported.exitCode, outputOf(exported)).toBe(0)
          // The control: the named folder did reach the drawing
          expect(
            shownText(await readFile(join(bundleDir, 'pages', 'fleet.page.html'), 'utf-8'))
          ).toContain('Kestrel Dawn')
          // And not one value of the instance, nor of the unnamed seed/ folder
          expect(
            await leaks(bundleDir, ['Grey Heron', 'GHN-404', 'Escalated to Marlow Tugs'])
          ).toEqual([])
        })
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-034: a write-only field, a seeded password and any secret a seed file holds are drawn as the •••••••• specimen, and the value is in no file of the bundle',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(150_000)
      // GIVEN: A seed folder holding a vessel's write-only radio key and the
      // harbour master's sign-in password
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, HARBOUR_CONSOLE)
        await writeSeedFolder(dir, HARBOUR_SEED)

        // WHEN: The bundle is exported with that folder
        const { bundleDir, result } = await exportBundle(configPath, dir, {
          pages: true,
          extra: ['--seed', join(dir, 'seed'), '--now', HARBOUR_NOW],
        })
        expect(result.exitCode, outputOf(result)).toBe(0)

        // THEN: The vessel page draws the radio key as the fixed specimen
        const vessel = (await defaultBoardOf(bundleDir, 'vessel')).html
        expect(shownText(vessel)).toContain('Kestrel Dawn')
        expect(shownText(vessel)).toMatch(/Radio key\s*••••••••/)

        // AND: Neither secret is in any file of the bundle, in any encoding
        for (const path of await listFiles(bundleDir)) {
          const bytes = await readFile(join(bundleDir, path))
          for (const secret of [SEEDED_RADIO_KEY, SEEDED_ADMIN_PASSWORD]) {
            expect(bytes.toString('latin1').includes(secret), `${path} carries ${secret}`).toBe(
              false
            )
            expect(
              bytes.toString('latin1').includes(Buffer.from(secret).toString('base64')),
              `${path} carries ${secret} in base64`
            ).toBe(false)
          }
        }
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-035: each new export flag is refused where it changes nothing or names nothing, naming the flag, the folder, the page or the state, and the refused export writes nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The harbour console, and no seed folder named missing-seed
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, HARBOUR_CONSOLE)
        await writeSeedFolder(dir, HARBOUR_SEED)
        const refusals: readonly {
          readonly args: readonly string[]
          readonly pages: boolean
          readonly names: readonly string[]
        }[] = [
          // --seed draws pages, so it needs them
          { args: ['--seed', join(dir, 'seed')], pages: false, names: ['--seed', '--pages'] },
          // a folder that does not exist
          { args: ['--seed', join(dir, 'missing-seed')], pages: true, names: ['missing-seed'] },
          // --records counts seeded records, so it needs --seed
          { args: ['--records', '2'], pages: true, names: ['--records', '--seed'] },
          {
            args: ['--seed', join(dir, 'seed'), '--records', 'zero'],
            pages: true,
            names: ['--records'],
          },
          // --now is an instant
          { args: ['--now', 'yesterday'], pages: true, names: ['--now'] },
          // a state of a page the config does not declare
          { args: ['--state', 'harbour-map:tab=history'], pages: true, names: ['harbour-map'] },
          // a state the page cannot be in, naming the states it can
          { args: ['--state', 'vessel:tab=cargo'], pages: true, names: ['tab=cargo', 'history'] },
          { args: ['--state', 'vessel:weather=storm'], pages: true, names: ['weather'] },
          // --prototype draws pages, so it needs them
          { args: ['--prototype'], pages: false, names: ['--prototype', '--pages'] },
          { args: ['--prototype=board'], pages: true, names: ['--prototype', 'app'] },
        ]

        for (const [at, refusal] of refusals.entries()) {
          await test.step(`refuses ${refusal.args.join(' ')}`, async () => {
            // WHEN: The export is asked for with the flag
            const { bundleDir, result } = await exportBundle(configPath, dir, {
              pages: refusal.pages,
              extra: refusal.args,
              name: `refused-${at}`,
            })

            // THEN: It exits 1, naming what it refuses
            expect(result.exitCode, outputOf(result)).toBe(1)
            for (const name of refusal.names) expect(outputOf(result)).toContain(name)

            // AND: It wrote no bundle
            expect(await listFiles(bundleDir).catch(() => [])).toEqual([])
          })
        }
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-036: a routed record page is drawn once per seeded record, up to five by default and --records <n> on request, each board titled with and showing its own record, the first record on the default board',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: Three seeded vessels
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, HARBOUR_CONSOLE)
        await writeSeedFolder(dir, HARBOUR_SEED)

        await test.step('one board per seeded vessel, each showing its own vessel', async () => {
          // THEN: One board per seeded vessel, each showing its own vessel
          // WHEN: The bundle is exported with the seed folder
          const { bundleDir, result } = await exportBundle(configPath, dir, {
            pages: true,
            extra: ['--seed', join(dir, 'seed'), '--now', HARBOUR_NOW],
            name: 'all-records',
          })
          expect(result.exitCode, outputOf(result)).toBe(0)

          // THEN: The vessel page has three boards, the first seeded vessel on the default one
          const boards = await boardsOfPage(bundleDir, 'vessel')
          const recordBoards = boards.filter(
            (board) => board.state === undefined || board.state.startsWith('record=')
          )
          expect(recordBoards).toHaveLength(3)
          expect(shownText((await defaultBoardOf(bundleDir, 'vessel')).html)).toContain(
            SEEDED_VESSELS[0]
          )

          // AND: Each board shows its own vessel's name and call sign, and its
          // title names the vessel
          for (const [vessel, callSign] of [
            [SEEDED_VESSELS[0], 'FKD-221'],
            [SEEDED_VESSELS[1], 'MTS-007'],
            [SEEDED_VESSELS[2], 'SMP-150'],
          ] as const) {
            const board = recordBoards.find((candidate) => candidate.entry.title.includes(vessel))
            expect(board, `no board is titled with ${vessel}`).toBeDefined()
            const text = shownText((board as DrawnBoard).html)
            expect(text).toContain(callSign)
            for (const other of SEEDED_VESSELS.filter((name) => name !== vessel)) {
              expect(text).not.toContain(other)
            }
          }
        })

        await test.step('--records 1 draws the first seeded vessel only', async () => {
          // THEN: --records 1 draws the first seeded vessel only
          const { bundleDir, result } = await exportBundle(configPath, dir, {
            pages: true,
            extra: ['--seed', join(dir, 'seed'), '--records', '1', '--now', HARBOUR_NOW],
            name: 'one-record',
          })
          expect(result.exitCode, outputOf(result)).toBe(0)
          const boards = (await boardsOfPage(bundleDir, 'vessel')).filter(
            (board) => board.state === undefined || board.state.startsWith('record=')
          )
          expect(boards).toHaveLength(1)
          expect(shownText((boards[0] as DrawnBoard).html)).toContain(SEEDED_VESSELS[0])
        })

        await test.step('past five seeded records, five boards are drawn', async () => {
          // THEN: Past five seeded records, five boards are drawn
          await writeSeedFolder(
            dir,
            {
              'vessels.yaml': `records:\n${Array.from(
                { length: 7 },
                (_, index) => `  - key: v${index}\n    fields:\n      name: Trawler ${index + 1}\n`
              ).join('')}`,
            },
            'many-seed'
          )
          const { bundleDir, result } = await exportBundle(configPath, dir, {
            pages: true,
            extra: ['--seed', join(dir, 'many-seed'), '--now', HARBOUR_NOW],
            name: 'many-records',
          })
          expect(result.exitCode, outputOf(result)).toBe(0)
          const boards = (await boardsOfPage(bundleDir, 'vessel')).filter(
            (board) => board.state === undefined || board.state.startsWith('record=')
          )
          expect(boards).toHaveLength(5)
        })
      } finally {
        await cleanup()
      }
    }
  )

  test(
    "CLI-DESIGN-SYSTEM-PAGES-EXPORT-037: with --seed the page is drawn as the seeded account of the role it is exported for, whose name fills $currentUser and whose rows an owner filter keeps, and auth and system sources are drawn from the folder's auth/ and system/ files",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(150_000)
      // GIVEN: A seed folder with two accounts (the harbour master Ada Martin,
      // an admin, and a skipper), one API key and one device pairing
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, HARBOUR_CONSOLE)
        await writeSeedFolder(dir, HARBOUR_SEED)

        // WHEN: The bundle is exported with that folder
        const { bundleDir, result } = await exportBundle(configPath, dir, {
          pages: true,
          extra: ['--seed', join(dir, 'seed'), '--now', HARBOUR_NOW],
        })
        expect(result.exitCode, outputOf(result)).toBe(0)
        const fleet = await readFile(join(bundleDir, 'pages', 'fleet.page.html'), 'utf-8')

        await test.step('the greeting names the seeded admin', async () => {
          // THEN: The greeting names the seeded admin
          expect(shownText(fleet)).toContain('On watch: Ada Martin')
          expect(shownText((await defaultBoardOf(bundleDir, 'fleet')).html)).toContain('Ada Martin')
        })

        await test.step('the owner-filtered grid keeps only the rows she skippers', async () => {
          // THEN: The owner-filtered grid keeps only the rows she skippers
          const id = treeNodeByKey(await readTree(bundleDir, 'fleet'), 'my-vessels').id
          const at = fleet.indexOf(`data-sovrium-id="${id}"`)
          expect(at, 'the owner-filtered grid is not drawn').toBeGreaterThan(-1)
          const mine = fleet.slice(at, fleet.indexOf('</table>', at))
          expect(shownText(mine)).toContain(SEEDED_VESSELS[0])
          expect(shownText(mine)).not.toContain(SEEDED_VESSELS[1])
          expect(shownText(mine)).not.toContain(SEEDED_VESSELS[2])
        })

        await test.step('the API keys table is drawn from auth/apiKeys.yaml', async () => {
          // THEN: The API keys table is drawn from auth/apiKeys.yaml
          const account = shownText(
            await readFile(join(bundleDir, 'pages', 'account.page.html'), 'utf-8')
          )
          expect(account).toContain('CI deploy')
          expect(account).toContain('sov_ci')
        })

        await test.step('the device page is drawn from system/device.yaml at its sample code', async () => {
          // THEN: The device page is drawn from system/device.yaml at its sample code
          const device = shownText(
            await readFile(join(bundleDir, 'pages', 'device.page.html'), 'utf-8')
          )
          expect(device).toContain('WDJB-MJHT')
          expect(device).toContain('Wheelhouse tablet')
        })

        await test.step('a source the folder does not cover is drawn as it was without --seed', async () => {
          // THEN: A source the folder does not cover is drawn as it was without --seed
          await writeSeedFolder(
            dir,
            { 'vessels.yaml': HARBOUR_SEED['vessels.yaml'] ?? '' },
            'partial-seed'
          )
          const partial = await exportBundle(configPath, dir, {
            pages: true,
            extra: ['--seed', join(dir, 'partial-seed'), '--now', HARBOUR_NOW],
            name: 'partial',
          })
          expect(partial.result.exitCode, outputOf(partial.result)).toBe(0)
          const plain = await expectPagesExport(configPath, dir, 'plain')
          for (const page of ['account', 'device']) {
            expect(
              await readFile(join(partial.bundleDir, 'pages', `${page}.page.html`), 'utf-8')
            ).toBe(await readFile(join(plain, 'pages', `${page}.page.html`), 'utf-8'))
          }
        })
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-038: relative dates and times are drawn against --now, so a seeded {{today-1d}} reads one day ago, and two exports with the same seed and the same --now are byte-identical',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: Kestrel Dawn last seen {{today-1d}}
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, HARBOUR_CONSOLE)
        await writeSeedFolder(dir, HARBOUR_SEED)

        // WHEN: The bundle is exported twice at the same instant
        const first = await exportBundle(configPath, dir, {
          pages: true,
          extra: ['--seed', join(dir, 'seed'), '--now', HARBOUR_NOW],
          name: 'first',
        })
        const second = await exportBundle(configPath, dir, {
          pages: true,
          extra: ['--seed', join(dir, 'seed'), '--now', HARBOUR_NOW],
          name: 'second',
        })
        expect(first.result.exitCode, outputOf(first.result)).toBe(0)
        expect(second.result.exitCode, outputOf(second.result)).toBe(0)

        // THEN: Her last sighting reads one day ago
        const vessel = shownText((await defaultBoardOf(first.bundleDir, 'vessel')).html)
        expect(vessel).toContain('Kestrel Dawn')
        expect(vessel).toMatch(/Last seen\s*(?:1 day ago|yesterday)/i)

        // AND: The two bundles are the same, file for file
        expect(await digestsOf(second.bundleDir)).toEqual(await digestsOf(first.bundleDir))
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-039: each page is drawn at its default state: the query branch its default selects, the record branch the drawn record matches, the role it is exported for named in the board title, and the node map records the state of every board',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(150_000)
      // GIVEN: The vessel page, gated by a tab query (default details), by
      // the record's status, and by role; the first seeded vessel is adrift
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, HARBOUR_CONSOLE)
        await writeSeedFolder(dir, HARBOUR_SEED)

        // WHEN: The bundle is exported with its pages and no --state
        const { bundleDir, result } = await exportBundle(configPath, dir, {
          pages: true,
          extra: ['--seed', join(dir, 'seed'), '--now', HARBOUR_NOW],
        })
        expect(result.exitCode, outputOf(result)).toBe(0)
        const board = await defaultBoardOf(bundleDir, 'vessel')
        const text = shownText(board.html)

        await test.step('the tab query is drawn at its default branch only', async () => {
          // THEN: The tab query is drawn at its default branch only
          expect(text).toContain('Hull and crew details')
          expect(text).not.toContain('Voyage history')
        })

        await test.step("the record gate draws the drawn vessel's branch only", async () => {
          // THEN: The record gate draws the drawn vessel's branch only
          expect(text).toContain('Kestrel Dawn')
          expect(text).toContain('This vessel is adrift.')
          expect(text).not.toContain('This vessel is moored.')
        })

        await test.step('the role it is drawn for sees its branch, and the title names that role', async () => {
          // THEN: The role it is drawn for sees its branch, and the title names that role
          expect(text).toContain('Harbour master tools')
          expect(board.entry.title).toContain('Vessel')
          expect(board.entry.title).toContain('admin')
        })

        await test.step('the page drawing under pages/ is drawn at the same state', async () => {
          // THEN: The page drawing under pages/ is drawn at the same state
          const page = shownText(
            await readFile(join(bundleDir, 'pages', 'vessel.page.html'), 'utf-8')
          )
          expect(page).toContain('Hull and crew details')
          expect(page).not.toContain('Voyage history')
          expect(page).not.toContain('This vessel is moored.')
        })

        await test.step('the node map keeps every branch and records the state of the board', async () => {
          // THEN: The node map keeps every branch and records the state of the board
          const map = await readNodeMap(bundleDir)
          const vessel = map.pages.find((candidate) => candidate.name === 'vessel')
          // Every branch is still a node of the map, the undrawn ones included
          const keys = (vessel?.nodes ?? []).map((node) => node.key)
          expect(keys).toEqual(expect.arrayContaining(['history-panel', 'moored-banner']))
          const boards = (vessel as unknown as { readonly boards?: readonly unknown[] }).boards
          expect(boards, 'the node map records no board of the vessel page').toBeDefined()
          expect(boards).toContainEqual(
            expect.objectContaining({
              file: board.file,
              state: expect.objectContaining({ tab: 'details', role: 'admin' }),
            })
          )
        })
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-040: --state <page>:<query>=<value> adds a board drawing only that branch, titled with the state and laid out under the default board, the default board unchanged and two exports byte-identical',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: The vessel page, whose tab query defaults to details
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, HARBOUR_CONSOLE)
        const plain = await expectPagesExport(configPath, dir, 'plain')

        // WHEN: It is exported with the history tab asked for, twice
        const runs = await Promise.all(
          ['first', 'second'].map((name) =>
            exportBundle(configPath, dir, {
              pages: true,
              extra: ['--state', 'vessel:tab=history'],
              name,
            })
          )
        )
        for (const run of runs) expect(run.result.exitCode, outputOf(run.result)).toBe(0)
        const [first, second] = runs.map((run) => run.bundleDir) as [string, string]

        await test.step('a second board draws the history branch only', async () => {
          // THEN: A second board draws the history branch only
          const history = await stateBoardOf(first, 'vessel', 'tab=history')
          expect(shownText(history.html)).toContain('Voyage history')
          expect(shownText(history.html)).not.toContain('Hull and crew details')
          expect(history.entry.title).toContain('tab=history')
        })

        await test.step('it sits under the default board', async () => {
          // THEN: It sits under the default board
          const history = await stateBoardOf(first, 'vessel', 'tab=history')
          const base = await defaultBoardOf(first, 'vessel')
          expect(history.entry.x).toBe(base.entry.x)
          expect(history.entry.y).toBeGreaterThan(base.entry.y + base.entry.h)
        })

        await test.step('the default board is the board a plain export draws', async () => {
          // THEN: The default board is the board a plain export draws
          expect((await defaultBoardOf(first, 'vessel')).html).toBe(
            (await defaultBoardOf(plain, 'vessel')).html
          )
          expect(await boardsOfPage(plain, 'vessel')).toHaveLength(1)
        })

        await test.step('two exports with the same states are byte-identical', async () => {
          // THEN: Two exports with the same states are byte-identical
          expect(await digestsOf(second)).toEqual(await digestsOf(first))
        })
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-041: --state theme=dark draws a board in the dark token values, and --state width=390 a 390 px board whose sidebar is folded behind a menu button with no horizontal scroll',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      test.setTimeout(180_000)
      // GIVEN: The fleet page, with its sidebar
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, HARBOUR_CONSOLE)
        const plain = await expectPagesExport(configPath, dir, 'plain')

        // WHEN: It is exported in dark and at a phone width
        const { bundleDir, result } = await exportBundle(configPath, dir, {
          pages: true,
          extra: ['--state', 'fleet:theme=dark', '--state', 'fleet:width=390'],
        })
        expect(result.exitCode, outputOf(result)).toBe(0)
        const canvas = canvasDirOf(bundleDir)

        await test.step('the dark board paints its root with the dark background token', async () => {
          // THEN: The dark board paints its root with the dark background token
          const dark = await stateBoardOf(bundleDir, 'fleet', 'theme=dark')
          const base = await defaultBoardOf(bundleDir, 'fleet')
          const rootBackground = async (file: string) => {
            await page.goto(`file://${join(canvas, file)}`)
            return page.evaluate(() => {
              const root = document.querySelector('[data-sovrium-page]') as HTMLElement
              return getComputedStyle(root).backgroundColor
            })
          }
          // The oracle: the default board's own stylesheet, asked for its dark background
          await page.goto(`file://${join(canvas, base.file)}`)
          const darkToken = await page.evaluate(() => {
            const probe = document.createElement('div')
            probe.className = 'dark'
            probe.innerHTML = '<div class="bg-background"></div>'
            document.body.append(probe)
            return getComputedStyle(probe.firstElementChild as HTMLElement).backgroundColor
          })
          const light = await rootBackground(base.file)
          expect(darkToken, 'the control: the dark token differs from the light one').not.toBe(
            light
          )
          expect(await rootBackground(dark.file)).toBe(darkToken)
          expect(dark.entry.title).toContain('dark')
        })

        await test.step('the default board is unchanged', async () => {
          // THEN: The default board is unchanged
          expect((await defaultBoardOf(bundleDir, 'fleet')).html).toBe(
            (await defaultBoardOf(plain, 'fleet')).html
          )
        })

        await test.step('the phone board is 390 px wide, folded, and never scrolls sideways', async () => {
          // THEN: The phone board is 390 px wide, folded, and never scrolls sideways
          const phone = await stateBoardOf(bundleDir, 'fleet', 'width=390')
          expect(phone.entry.w).toBe(390)
          await page.setViewportSize({ width: 390, height: 844 })
          await page.goto(`file://${join(canvas, phone.file)}`)
          expect(
            await page.evaluate(() => document.documentElement.scrollWidth)
          ).toBeLessThanOrEqual(390)
          // The sidebar's own links are folded away, behind a button that opens it
          await expect(page.getByRole('link', { name: 'Account' })).toBeHidden()
          await expect(
            page.locator('[data-sidebar="trigger"], [data-slot="sidebar-trigger"]').first()
          ).toBeVisible()
          // The control: at the board width the same links are drawn
          await page.setViewportSize({ width: 1280, height: 844 })
          await page.goto(`file://${join(canvas, (await defaultBoardOf(bundleDir, 'fleet')).file)}`)
          await expect(page.getByRole('link', { name: 'Account' })).toBeVisible()
        })
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-042: --state role=* draws one board per role the page admits with only that role branches, as that role seeded account; data=empty draws every island empty; data=loading draws their skeletons, which no other board carries',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      test.setTimeout(180_000)
      // GIVEN: The fleet and vessel pages, the harbour master (admin) and a
      // skipper seeded
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, HARBOUR_CONSOLE)
        await writeSeedFolder(dir, HARBOUR_SEED)

        // WHEN: Every role, the empty fleet and the loading fleet are asked for
        const { bundleDir, result } = await exportBundle(configPath, dir, {
          pages: true,
          extra: [
            '--seed',
            join(dir, 'seed'),
            '--now',
            HARBOUR_NOW,
            '--state',
            'vessel:role=*',
            '--state',
            'fleet:role=*',
            '--state',
            'fleet:data=empty',
            '--state',
            'fleet:data=loading',
          ],
        })
        expect(result.exitCode, outputOf(result)).toBe(0)

        await test.step('one board per role, each with only its branches, titled with the role', async () => {
          // THEN: One board per role, each with only its branches, titled with the role
          const admin = await stateBoardOf(bundleDir, 'vessel', 'role=admin')
          const skipper = await stateBoardOf(bundleDir, 'vessel', 'role=skipper')
          expect(shownText(admin.html)).toContain('Harbour master tools')
          expect(shownText(skipper.html)).not.toContain('Harbour master tools')
          expect(admin.entry.title).toContain('admin')
          expect(skipper.entry.title).toContain('skipper')
        })

        await test.step("a role's board is drawn as that role's seeded account", async () => {
          // THEN: A role's board is drawn as that role's seeded account
          const skipper = shownText((await stateBoardOf(bundleDir, 'fleet', 'role=skipper')).html)
          expect(skipper).toContain('On watch: Bruno Lefebvre')
          expect(skipper).not.toContain('Ada Martin')
        })

        await test.step('data=empty draws every island of the page empty', async () => {
          // THEN: Data=empty draws every island of the page empty
          const empty = await stateBoardOf(bundleDir, 'fleet', 'data=empty')
          for (const vessel of SEEDED_VESSELS) expect(shownText(empty.html)).not.toContain(vessel)
          await page.setContent(empty.html)
          await expect(page.locator('tbody tr:has(td)')).toHaveCount(0)
        })

        await test.step('data=loading draws the skeletons, and only on its own board', async () => {
          // THEN: Data=loading draws the skeletons, and only on its own board
          const loading = await stateBoardOf(bundleDir, 'fleet', 'data=loading')
          await page.setContent(loading.html)
          expect(await page.locator(LOADING_MARKERS).count()).toBeGreaterThan(0)
          for (const board of (await boardsOfPage(bundleDir, 'fleet')).filter(
            (candidate) => candidate.state !== 'data=loading'
          )) {
            await page.setContent(board.html)
            await expect(page.locator(LOADING_MARKERS), board.file).toHaveCount(0)
          }
        })
      } finally {
        await cleanup()
      }
    }
  )

  test(
    "CLI-DESIGN-SYSTEM-PAGES-EXPORT-043: --state page=404, page=403 and page=500 draw the app's own answers for that page, form.<name>=refused the form after a server refusal with its fields kept, and session=expired the sign-in page a lapsed session is sent to",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(150_000)
      // GIVEN: The harbour console, with its own /404, /500 and /login pages,
      // a ledger closed to all but the harbour master, and the radio-call form
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, HARBOUR_CONSOLE)

        // WHEN: The bundle is exported with each answer asked for
        const { bundleDir, result } = await exportBundle(configPath, dir, {
          pages: true,
          extra: [
            '--state',
            'vessel:page=404',
            '--state',
            'ledger:page=403',
            '--state',
            'fleet:page=500',
            '--state',
            'vessel:form.log-call=refused',
            '--state',
            'fleet:session=expired',
          ],
        })
        expect(result.exitCode, outputOf(result)).toBe(0)

        await test.step("page=404 draws the app's not-found page", async () => {
          // THEN: Page=404 draws the app's not-found page
          const board = await stateBoardOf(bundleDir, 'vessel', 'page=404')
          expect(shownText(board.html)).toContain('No such berth in this harbour')
          expect(board.entry.title).toContain('404')
        })

        await test.step('page=403 draws what a refused reader gets: the not-found page, never the ledger', async () => {
          // THEN: Page=403 draws what a refused reader gets: the not-found page, never the ledger
          const text = shownText((await stateBoardOf(bundleDir, 'ledger', 'page=403')).html)
          expect(text).toContain('No such berth in this harbour')
          expect(text).not.toContain('Harbour dues ledger')
        })

        await test.step("page=500 draws the app's error page", async () => {
          // THEN: Page=500 draws the app's error page
          const text = shownText((await stateBoardOf(bundleDir, 'fleet', 'page=500')).html)
          expect(text).toContain('The harbour console hit rough water')
        })

        await test.step('form.log-call=refused draws the refusal beside the fields it kept', async () => {
          // THEN: Form.log-call=refused draws the refusal beside the fields it kept
          const refused = (await stateBoardOf(bundleDir, 'vessel', 'form.log-call=refused')).html
          const form = /<form\b[\s\S]*?<\/form>/.exec(refused)?.[0] ?? ''
          expect(form, 'the refused board draws no form').not.toBe('')
          expect(form).toMatch(/role="alert"/)
          expect(shownText(form)).toContain('What happened')
          // The default board draws the same form with no refusal
          const base = /<form\b[\s\S]*?<\/form>/.exec(
            (await defaultBoardOf(bundleDir, 'vessel')).html
          )?.[0]
          expect(base).not.toMatch(/role="alert"/)
        })

        await test.step('session=expired draws the sign-in page the fleet sends a lapsed session to', async () => {
          // THEN: Session=expired draws the sign-in page the fleet sends a lapsed session to
          const board = await stateBoardOf(bundleDir, 'fleet', 'session=expired')
          expect(shownText(board.html)).toContain('Sign in to the harbour console')
          expect(shownText(board.html)).not.toContain('Register a vessel')
        })
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-044: with --prototype a Claude Design board links to the board of its target, a query to its state board and a row to its record board, an outside link keeps #, a form submits to its success board without posting, and a board loads nothing from the network but the https images the config names',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      test.setTimeout(240_000)
      // GIVEN: The harbour console with its seed folder, exported as a
      // clickable prototype with the history tab drawn as a board of its own
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, HARBOUR_CONSOLE)
        await writeSeedFolder(dir, HARBOUR_SEED)
        const flags = [
          '--seed',
          join(dir, 'seed'),
          '--now',
          HARBOUR_NOW,
          '--state',
          'vessel:tab=history',
          '--prototype',
        ]
        // WHEN: It is exported twice as a clickable prototype
        const first = await exportBundle(configPath, dir, {
          pages: true,
          extra: flags,
          name: 'first',
        })
        const second = await exportBundle(configPath, dir, {
          pages: true,
          extra: flags,
          name: 'second',
        })
        expect(first.result.exitCode, outputOf(first.result)).toBe(0)
        const bundleDir = first.bundleDir
        const canvas = canvasDirOf(bundleDir)
        const index = await readCanvas(bundleDir)
        const fleet = await defaultBoardOf(bundleDir, 'fleet')
        const relativeTo = (from: string, to: string) => posix.relative(posix.dirname(from), to)

        await test.step('two prototype exports are byte-identical', async () => {
          // THEN: Two prototype exports are byte-identical
          expect(await digestsOf(second.bundleDir)).toEqual(await digestsOf(bundleDir))
        })

        await test.step('a link inside the app leads to its target board, and the board is interactive', async () => {
          // THEN: A link inside the app leads to its target board, and the board is interactive
          const account = await defaultBoardOf(bundleDir, 'account')
          expect(fleet.html).toContain(`href="${relativeTo(fleet.file, account.file)}"`)
          expect(index.boards[fleet.file]?.is_interactive).toBe(true)
        })

        await test.step('a link outside the app keeps # and names where it leads', async () => {
          // THEN: A link outside the app keeps # and names where it leads
          const tide = /<a\b[^>]*>(?:(?!<\/a>)[\s\S])*Tide tables/.exec(fleet.html)?.[0] ?? ''
          expect(tide).toMatch(/\shref="#"/)
          expect(tide).not.toContain('.dc.html')
        })

        await test.step('a query link picks the state board drawn for it', async () => {
          // THEN: A query link picks the state board drawn for it
          const vessel = await defaultBoardOf(bundleDir, 'vessel')
          const history = await stateBoardOf(bundleDir, 'vessel', 'tab=history')
          expect(vessel.html).toContain(`href="${relativeTo(vessel.file, history.file)}"`)
        })

        await test.step('no drawn form posts, anywhere on the canvas', async () => {
          // THEN: No drawn form posts, anywhere on the canvas
          for (const file of index.order) {
            const html = await readFile(join(canvas, file), 'utf-8')
            expect(html, file).not.toMatch(/<form\b[^>]*\smethod="post"/i)
            expect(html, file).not.toMatch(/<form\b[^>]*\saction=/i)
          }
        })

        await installDesignComponentHost(canvas)
        const requested = recordNetwork(page)
        const violations: string[] = []
        await page.exposeFunction('reportViolation', (uri: string) => violations.push(uri))
        await page.addInitScript(() => {
          document.addEventListener('securitypolicyviolation', (event) =>
            (window as unknown as { reportViolation: (uri: string) => void }).reportViolation(
              event.blockedURI
            )
          )
        })
        // The config's own image is answered; any other address would be too,
        // so only the board's own policy can stop a request from leaving
        await page.route('https://**/*', (route) =>
          route.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from([]) })
        )

        await test.step('in Play, a row leads to the board of its own record', async () => {
          // THEN: In Play, a row leads to the board of its own record
          await playBoard(page, join(canvas, fleet.file))
          await page.getByRole('row', { name: new RegExp(SEEDED_VESSELS[1]) }).click()
          await expect(page.locator('html[data-dc-ready]')).toHaveCount(1)
          await expect(page.getByRole('heading', { level: 1 })).toHaveText(SEEDED_VESSELS[1])
        })

        await test.step('in Play, a submitted form shows its success board and posts nothing', async () => {
          // THEN: In Play, a submitted form shows its success board and posts nothing
          await playBoard(page, join(canvas, (await defaultBoardOf(bundleDir, 'register')).file))
          await page.getByLabel('Name').fill('Orbit')
          await page.getByRole('button', { name: /submit|register|save/i }).click()
          await expect(page.locator('html[data-dc-ready]')).toHaveCount(1)
          expect(page.url()).toContain(
            (await defaultBoardOf(bundleDir, 'vessel')).file.split('/').at(-1)
          )
        })

        await test.step('the boards fetched nothing but the image the config names', async () => {
          // THEN: The boards fetched nothing but the image the config names
          await playBoard(page, join(canvas, fleet.file))
          const fetched = await page.evaluate(() =>
            fetch('https://collector.harbour.example/beacon').then(
              () => 'sent',
              () => 'blocked'
            )
          )
          expect(fetched, 'a board script reached another site').toBe('blocked')
          // The violation event reaches the page after the refused fetch settles
          await expect
            .poll(() => violations)
            .toContainEqual(expect.stringContaining('collector.harbour.example'))
          expect(
            requested.filter((url) => url !== 'https://images.harbour.example/north-quay.png')
          ).toEqual([])
        })
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-045: in Play a prototype board opens and closes its sidebar, menu and dialog, switches its theme, and searches, sorts, pages and opens the row menu of its table over the drawn rows',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      test.setTimeout(240_000)
      // GIVEN: The fleet page exported as a clickable prototype from the seed
      // folder, at its board width and at a phone width
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, HARBOUR_CONSOLE)
        await writeSeedFolder(dir, HARBOUR_SEED)
        // WHEN: The fleet is exported as a clickable prototype and opened in Play
        const { bundleDir, result } = await exportBundle(configPath, dir, {
          pages: true,
          extra: [
            '--seed',
            join(dir, 'seed'),
            '--now',
            HARBOUR_NOW,
            '--state',
            'fleet:width=390',
            '--prototype',
          ],
        })
        expect(result.exitCode, outputOf(result)).toBe(0)
        const canvas = canvasDirOf(bundleDir)
        await installDesignComponentHost(canvas)
        const fleet = join(canvas, (await defaultBoardOf(bundleDir, 'fleet')).file)
        const grid = page.getByRole('table').first()
        const bodyRows = grid.locator('tbody tr')

        await test.step('the folded sidebar opens from its button and closes again', async () => {
          // THEN: The folded sidebar opens from its button and closes again
          await page.setViewportSize({ width: 390, height: 844 })
          await playBoard(
            page,
            join(canvas, (await stateBoardOf(bundleDir, 'fleet', 'width=390')).file)
          )
          const account = page.getByRole('link', { name: 'Account' })
          await expect(account).toBeHidden()
          const trigger = page
            .locator('[data-sidebar="trigger"], [data-slot="sidebar-trigger"]')
            .first()
          await trigger.click()
          await expect(account).toBeVisible()
          await page.keyboard.press('Escape')
          await expect(account).toBeHidden()
        })

        await page.setViewportSize({ width: 1280, height: 900 })
        await playBoard(page, fleet)

        await test.step('the menu opens and closes', async () => {
          // THEN: The menu opens and closes
          const item = page.getByRole('menuitem', { name: 'Export manifest' })
          await expect(item).toBeHidden()
          await page.getByRole('button', { name: 'Fleet actions' }).click()
          await expect(item).toBeVisible()
          await page.keyboard.press('Escape')
          await expect(item).toBeHidden()
        })

        await test.step('the dialog opens from its button and closes', async () => {
          // THEN: The dialog opens from its button and closes
          const dialog = page.getByRole('dialog', { name: 'Radio procedure' })
          await expect(dialog).toBeHidden()
          await page.getByRole('button', { name: 'Radio procedure' }).click()
          await expect(dialog).toBeVisible()
          await expect(dialog).toContainText('Call the harbour master on channel 12.')
          await dialog.getByRole('button', { name: /close/i }).click()
          await expect(dialog).toBeHidden()
        })

        await test.step('the theme toggle switches the board to dark and back', async () => {
          // THEN: The theme toggle switches the board to dark and back
          const isDark = () => page.evaluate(() => document.querySelector('.dark') !== null)
          expect(await isDark()).toBe(false)
          await page
            .getByRole('button', { name: /theme|dark/i })
            .first()
            .click()
          expect(await isDark()).toBe(true)
          await page
            .getByRole('button', { name: /theme|light/i })
            .first()
            .click()
          expect(await isDark()).toBe(false)
        })

        await test.step('the grid pages through the drawn rows two at a time', async () => {
          // THEN: The grid pages through the drawn rows two at a time
          await expect(bodyRows).toHaveCount(2)
          await page.getByRole('button', { name: /next/i }).first().click()
          await expect(bodyRows).toHaveCount(1)
          await expect(bodyRows.first()).toContainText(SEEDED_VESSELS[2])
          await page
            .getByRole('button', { name: /previous/i })
            .first()
            .click()
          await expect(bodyRows).toHaveCount(2)
        })

        await test.step('sorting the vessel column reorders the rows', async () => {
          // THEN: Sorting the vessel column reorders the rows
          // Ascending, the first page opens on Kestrel Dawn; descending, on Saint-Malo Pilot
          await page.getByRole('columnheader', { name: /Vessel/ }).click()
          await expect(bodyRows.first()).toContainText(SEEDED_VESSELS[0])
          await page.getByRole('columnheader', { name: /Vessel/ }).click()
          await expect(bodyRows.first()).toContainText(SEEDED_VESSELS[2])
        })

        await test.step('the search keeps only the rows that match', async () => {
          // THEN: The search keeps only the rows that match
          await page.getByPlaceholder('Search vessels').fill('Marlow')
          await expect(bodyRows).toHaveCount(1)
          await expect(bodyRows.first()).toContainText(SEEDED_VESSELS[1])
          await page.getByPlaceholder('Search vessels').fill('')
          await expect(bodyRows).toHaveCount(2)
        })

        await test.step('a row menu opens on its row', async () => {
          // THEN: A row menu opens on its row
          await bodyRows
            .first()
            .getByRole('button', { name: /actions|more|open menu/i })
            .click()
          await expect(page.getByRole('menuitem', { name: 'Delete' })).toBeVisible()
        })
      } finally {
        await cleanup()
      }
    }
  )

  test(
    "CLI-DESIGN-SYSTEM-PAGES-EXPORT-046: in Play a prototype form validates as the app declares, with the app's messages, moves between its steps, shows its prefill locked, holds its submit button while it submits, and shows its success message without leaving the board",
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      test.setTimeout(240_000)
      // GIVEN: The vessel page, whose two-step radio-call form is prefilled
      // and locked to the vessel, and the whale form that answers with a message
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, HARBOUR_CONSOLE)
        await writeSeedFolder(dir, HARBOUR_SEED)
        // WHEN: It is exported as a clickable prototype and the vessel board is played
        const { bundleDir, result } = await exportBundle(configPath, dir, {
          pages: true,
          extra: ['--seed', join(dir, 'seed'), '--now', HARBOUR_NOW, '--prototype'],
        })
        expect(result.exitCode, outputOf(result)).toBe(0)
        const canvas = canvasDirOf(bundleDir)
        await installDesignComponentHost(canvas)
        const vesselBoard = join(canvas, (await defaultBoardOf(bundleDir, 'vessel')).file)
        await playBoard(page, vesselBoard)
        const form = page.locator('form').filter({ hasText: 'What happened' })

        await test.step('the prefilled vessel is locked: it cannot be edited on this board', async () => {
          // THEN: The prefilled vessel is locked: it cannot be edited on this board
          const vessel = form.getByLabel('Vessel')
          const editable = await vessel.isEditable().catch(() => false)
          expect(editable, 'the locked prefill can be edited').toBe(false)
        })

        await test.step('a required field left empty stops the step, with its message', async () => {
          // THEN: A required field left empty stops the step, with its message
          await form.getByRole('button', { name: /next/i }).click()
          const what = form.getByLabel('What happened')
          await expect(what).toBeVisible()
          await expect(what).toHaveAttribute('aria-invalid', 'true')
          await expect.poll(() => describedText(what)).not.toBe('')
          expect(page.url()).toBe(`file://${vesselBoard}`)
        })

        await test.step('Next and Back move between the steps, keeping what was typed', async () => {
          // THEN: Next and Back move between the steps, keeping what was typed
          await form.getByLabel('What happened').fill('Mooring line parted')
          await form.getByRole('button', { name: /next/i }).click()
          await expect(form.getByLabel('Your email')).toBeVisible()
          await expect(form.getByLabel('What happened')).toBeHidden()
          await form.getByRole('button', { name: /back|previous/i }).click()
          await expect(form.getByLabel('What happened')).toHaveValue('Mooring line parted')
          await form.getByRole('button', { name: /next/i }).click()
        })

        await test.step('an email field refuses what is not an email, on blur and on submit', async () => {
          // THEN: An email field refuses what is not an email, on blur and on submit
          const email = form.getByLabel('Your email')
          await email.fill('not-an-email')
          await email.blur()
          await expect(email).toHaveAttribute('aria-invalid', 'true')
          await expect.poll(() => describedText(email)).not.toBe('')
          await form.getByRole('button', { name: /submit|send|log/i }).click()
          await expect(email).toHaveAttribute('aria-invalid', 'true')
          expect(page.url()).toBe(`file://${vesselBoard}`)
        })

        await test.step('a form answering with a message holds its button, then shows the message in place', async () => {
          // THEN: A form answering with a message holds its button, then shows the message in place
          const whaleBoard = join(canvas, (await defaultBoardOf(bundleDir, 'whale')).file)
          await playBoard(page, whaleBoard)
          await page.evaluate(() => {
            const seen: string[] = []
            ;(window as unknown as { disabledSeen: string[] }).disabledSeen = seen
            new MutationObserver(() => {
              const button = document.querySelector('form button[type="submit"]')
              if (button instanceof HTMLButtonElement && button.disabled) seen.push('disabled')
            }).observe(document.body, { subtree: true, attributes: true, childList: true })
          })
          await page.getByLabel('Position').fill('47.6N 3.4W')
          await page.getByRole('button', { name: /submit|send|report/i }).click()
          await expect(page.getByText('Sighting sent to the coastguard')).toBeVisible()
          expect(
            await page.evaluate(
              () => (window as unknown as { disabledSeen: string[] }).disabledSeen
            )
          ).toContain('disabled')
          expect(page.url()).toBe(`file://${whaleBoard}`)
        })
      } finally {
        await cleanup()
      }
    }
  )

  test(
    "CLI-DESIGN-SYSTEM-PAGES-EXPORT-047: a Claude Design board mounts the design system's own component for each kit node that has one, from the bundle installed on the canvas, keeps markup for the rest, carries no export metadata, and the canvas is laid out in titled section rows, one canvas page per section, each board titled with its page title",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: The harbour console: public pages (its not-found page), a
      // sign-in page, signed-in pages and a page for the harbour master only
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, HARBOUR_CONSOLE)

        // WHEN: The bundle is exported with its pages, twice
        const bundleDir = await expectPagesExport(configPath, dir, 'first')
        const again = await expectPagesExport(configPath, dir, 'second')
        const canvas = canvasDirOf(bundleDir)
        const index = await readCanvas(bundleDir)
        const project = join(bundleDir, 'adapters', 'claude-design', 'project', 'components')
        const header = /@ds-bundle: (\{[^\n]*?\}) \*\//.exec(
          await readFile(join(project, 'bundle.js'), 'utf-8')
        )?.[1]
        const declared = JSON.parse(header ?? '{}') as {
          readonly namespace: string
          readonly components: readonly { readonly name: string }[]
        }
        const exports = new Set(declared.components.map((component) => component.name))
        const fleet = await defaultBoardOf(bundleDir, 'fleet')

        await test.step('the outline button is the bundle Button, with its variant as a prop and its id', async () => {
          // THEN: The outline button is the bundle Button, with its variant as a prop and its id
          const button =
            /<x-import\b[^>]*data-sovrium-id="[^"]*"[^>]*>(?:(?!<\/x-import>)[\s\S])*Radio procedure/.exec(
              fleet.html
            )?.[0]
          expect(button, 'the outline button is not mounted from the bundle').toBeDefined()
          expect(button).toContain(`component-from-global-scope="${declared.namespace}.Button"`)
          expect(button).toContain('variant="outline"')
        })

        await test.step('every mounted component is one the bundle exports, and a type with none stays markup', async () => {
          // THEN: Every mounted component is one the bundle exports, and a type with none stays markup
          const mounted = [...fleet.html.matchAll(/component-from-global-scope="([^"]+)"/g)].map(
            (match) => match[1] ?? ''
          )
          for (const name of mounted) {
            expect(name.startsWith(`${declared.namespace}.`), name).toBe(true)
            expect(exports.has(name.split('.')[1] ?? ''), `${name} is not in the bundle`).toBe(true)
          }
          // A text paragraph has no bundle export: it is drawn as markup, stamped
          const greetingId = treeNodeByKey(await readTree(bundleDir, 'fleet'), 'greeting').id
          expect(fleet.html).toMatch(new RegExp(`<p\\b[^>]*data-sovrium-id="${greetingId}"`))
        })

        await test.step('the bundle the boards mount is installed on the canvas and loaded after support.js', async () => {
          // THEN: The bundle the boards mount is installed on the canvas and loaded after support.js
          const folder = 'harbour-console'
          const installed = join(canvas, 'ds', folder, 'components', 'bundle.js')
          expect(await readFile(installed)).toEqual(await readFile(join(project, 'bundle.js')))
          const scripts = [...fleet.html.matchAll(/<script\b[^>]*\ssrc="([^"]+)"/g)].map(
            (match) => match[1] ?? ''
          )
          expect(scripts[0]).toBe('./support.js')
          expect(
            scripts.map((src) => posix.normalize(posix.join(posix.dirname(fleet.file), src)))
          ).toContain(`ds/${folder}/components/bundle.js`)
        })

        await test.step('no board carries the export metadata', async () => {
          // THEN: No board carries the export metadata
          for (const file of index.order) {
            expect(await readFile(join(canvas, file), 'utf-8'), file).not.toContain(
              'data-sovrium-export'
            )
          }
        })

        await test.step('boards are grouped in rows by section, each row under a title note, one canvas page per row', async () => {
          // THEN: Boards are grouped in rows by section, each row under a title note, one canvas page per row
          const [fleetRow, vesselRow, loginRow, ledgerRow, notFoundRow] = await Promise.all(
            ['fleet', 'vessel', 'login', 'ledger', 'not-found'].map(
              async (name) => (await defaultBoardOf(bundleDir, name)).entry
            )
          )
          // Signed-in pages share a row; sign-in, operator and public pages each have their own
          expect(vesselRow?.y).toBe(fleetRow?.y)
          const rows = new Set([fleetRow?.y, loginRow?.y, ledgerRow?.y, notFoundRow?.y])
          expect(rows.size).toBe(4)
          // One canvas page per row
          expect(index.pages).toHaveLength(4)
          expect(vesselRow?.page).toBe(fleetRow?.page)
          // Each row sits under a title note, above its first board
          for (const row of [fleetRow, loginRow, ledgerRow, notFoundRow]) {
            const note = Object.values(index.notes).find(
              (candidate) => candidate.y < (row?.y ?? 0) && candidate.y > (row?.y ?? 0) - 200
            )
            expect(note, `no title note above the row at y=${row?.y}`).toBeDefined()
            expect(note?.text.trim()).not.toBe('')
          }
          // 80 px between two boards of a row
          const signedIn = Object.values(index.boards)
            .filter((board) => board.y === fleetRow?.y)
            .toSorted((a, b) => a.x - b.x)
          for (const [at, board] of signedIn.slice(1).entries()) {
            const previous = signedIn[at] as CanvasBoardEntry
            expect(board.x - (previous.x + previous.w)).toBe(80)
          }
        })

        await test.step('boards are titled with the page title, the canvas with the app name', async () => {
          // THEN: Boards are titled with the page title, the canvas with the app name
          expect(fleet.entry.title).toBe('Fleet')
          expect((await defaultBoardOf(bundleDir, 'ledger')).entry.title).toBe('Harbour ledger')
          expect(index.title).toBe('harbour-console')
        })

        await test.step('two exports stay byte-identical', async () => {
          // THEN: Two exports stay byte-identical
          expect(await digestsOf(again)).toEqual(await digestsOf(bundleDir))
        })
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-048: with --prototype=app one Prototype board holds every page over one in-memory store seeded from the export, where a creation, an update and a delete carry across views under the table permissions of the role it is played as, and Reset returns the seed',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      test.setTimeout(240_000)
      // GIVEN: The harbour console exported as a stateful prototype from its
      // seed folder, with a listing page whose rows open the website each
      // vessel was listed with
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, LISTED_HARBOUR_CONSOLE)
        await writeSeedFolder(dir, HARBOUR_SEED)
        // WHEN: It is exported as a stateful prototype and its Prototype board is played
        const { bundleDir, result } = await exportBundle(configPath, dir, {
          pages: true,
          extra: ['--seed', join(dir, 'seed'), '--now', HARBOUR_NOW, '--prototype=app'],
        })
        expect(result.exitCode, outputOf(result)).toBe(0)
        const canvas = canvasDirOf(bundleDir)
        const index = await readCanvas(bundleDir)
        const prototypeFile = index.order.find((file) => file.endsWith('/Prototype.dc.html'))
        expect(prototypeFile, 'the canvas has no Prototype board').toBeDefined()
        const entry = index.boards[prototypeFile as string] as CanvasBoardEntry & {
          readonly expand?: string
        }
        expect(entry.is_interactive).toBe(true)
        expect(entry.expand).toBe('fill')
        const board = join(canvas, prototypeFile as string)
        await installDesignComponentHost(canvas)
        const requested = recordNetwork(page)
        await page.route('https://**/*', (route) =>
          route.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from([]) })
        )
        await playBoard(page, board)
        const search = page.getByPlaceholder('Search vessels')
        const rows = page.getByRole('table').first().locator('tbody tr')
        const toFleet = () => page.getByRole('link', { name: 'Fleet' }).first().click()

        await test.step('a vessel registered on one view is listed on the fleet view', async () => {
          // THEN: A vessel registered on one view is listed on the fleet view
          await page.getByRole('link', { name: 'Register a vessel' }).click()
          await page.getByLabel('Name').fill('Orbit')
          await page.getByRole('button', { name: /submit|register|save/i }).click()
          // The form's success leads to the new vessel's own view
          await expect(page.getByRole('heading', { level: 1 })).toHaveText('Orbit')
          await toFleet()
          await search.fill('Orbit')
          await expect(rows).toHaveCount(1)
          await expect(rows.first()).toContainText('Orbit')
          await search.fill('')
          // Kestrel Dawn is on the fleet grid and on the grid of the vessels she skippers
          await expect(rows.filter({ hasText: SEEDED_VESSELS[0] })).toHaveCount(1)
        })

        await test.step('a vessel stopped on its view reads Stopped there and on the fleet view', async () => {
          // THEN: A vessel stopped on its view reads Stopped there and on the fleet view
          await search.fill(SEEDED_VESSELS[0])
          await rows.first().click()
          await page.getByRole('button', { name: 'Stop the vessel' }).click()
          await expect(page.getByText(/Status\s*Stopped/)).toBeVisible()
          await toFleet()
          await search.fill(SEEDED_VESSELS[0])
          await expect(rows.first()).toContainText('Stopped')
        })

        await test.step('Reset returns every view to the seed', async () => {
          // THEN: Reset returns every view to the seed
          await page.getByRole('button', { name: 'Reset' }).click()
          await toFleet()
          await search.fill('Orbit')
          await expect(rows).toHaveCount(0)
          await search.fill(SEEDED_VESSELS[0])
          await expect(rows.first()).toContainText('Adrift')
        })

        await test.step('a delete is offered only to a role the table lets delete', async () => {
          // THEN: A delete is offered only to a role the table lets delete
          const deleteItem = page.getByRole('menuitem', { name: 'Delete' })
          const openRowMenu = () =>
            rows
              .first()
              .getByRole('button', { name: /actions|more|open menu/i })
              .click()
          await search.fill(SEEDED_VESSELS[1])
          await openRowMenu()
          await expect(deleteItem).toBeVisible()
          await deleteItem.click()
          await search.fill(SEEDED_VESSELS[1])
          await expect(rows).toHaveCount(0)

          // The role a viewer plays is a Tweak of the board: played as a
          // skipper, whom the table does not let delete
          const html = await readFile(board, 'utf-8')
          const props = JSON.parse(/data-props='([^']*)'/.exec(html)?.[1] ?? '{}') as Record<
            string,
            {
              readonly editor?: string
              readonly options?: readonly string[]
              readonly default?: unknown
            }
          >
          expect(props['role']?.editor).toBe('enum')
          expect(props['role']?.options).toEqual(expect.arrayContaining(['admin', 'skipper']))
          const asSkipper = join(dirname(board), 'AsSkipper.dc.html')
          await writeFile(
            asSkipper,
            html.replace(
              /data-props='([^']*)'/,
              (_match, json: string) =>
                `data-props='${JSON.stringify({ ...JSON.parse(json), role: { ...props['role'], default: 'skipper' } })}'`
            ),
            'utf-8'
          )
          await playBoard(page, asSkipper)
          await toFleet()
          await search.fill(SEEDED_VESSELS[2])
          const menu = rows.first().getByRole('button', { name: /actions|more|open menu/i })
          if ((await menu.count()) > 0) await menu.click()
          await expect(page.getByRole('menuitem', { name: 'Delete' })).toHaveCount(0)
        })

        await test.step('a website typed as a javascript: address is never followed', async () => {
          // THEN: A website typed as a javascript: address is never followed
          // WHEN: A vessel is listed with a website that is a script, and its row is clicked
          await page.getByRole('link', { name: 'listing' }).first().click()
          await page.getByLabel('Listing').fill('Night Heron')
          await page.getByLabel('Website').fill(SCRIPT_WEBSITE)
          await page.getByRole('button', { name: /submit|save/i }).click()
          await expect(page.getByText('Vessel listed')).toBeVisible()
          // The control: the listing was written to the store and is listed
          const listed = page
            .getByRole('table')
            .first()
            .locator('tbody tr', { hasText: 'Night Heron' })
          await expect(listed).toHaveCount(1)
          await listed.click()
          // The board still plays: the listed vessel is on the fleet view
          await toFleet()
          await search.fill('Night Heron')
          await expect(rows).toHaveCount(1)
          // And the script never ran. A javascript: address runs in a later
          // task, never before the click returns, so its mark is read after
          // the page has had half a second to run it
          const ran = await page.evaluate(
            () =>
              new Promise<boolean>((resolve) =>
                setTimeout(
                  () => resolve(document.documentElement.hasAttribute('data-sovrium-pwned')),
                  500
                )
              )
          )
          expect(ran, 'the javascript: website was followed').toBe(false)
          expect(page.url()).toBe(`file://${join(dirname(board), 'AsSkipper.dc.html')}`)
        })

        await test.step('the board sent nothing anywhere while it was played', async () => {
          // THEN: The board sent nothing anywhere while it was played
          expect(
            requested.filter((url) => url !== 'https://images.harbour.example/north-quay.png')
          ).toEqual([])
        })
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-049: --prototype=app is opt-in and leaves the page boards as --prototype draws them; a form that only starts an automation is answered without changing a row and listed as not simulated; the store holds no secret; two exports stay byte-identical',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      test.setTimeout(240_000)
      // GIVEN: The harbour console and its seed folder
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, HARBOUR_CONSOLE)
        await writeSeedFolder(dir, HARBOUR_SEED)
        const base = ['--seed', join(dir, 'seed'), '--now', HARBOUR_NOW]
        // WHEN: It is exported as a clickable prototype, then twice as a stateful one
        const clickable = await exportBundle(configPath, dir, {
          pages: true,
          extra: [...base, '--prototype'],
          name: 'clickable',
        })
        const runs = await Promise.all(
          ['stateful', 'stateful-again'].map((name) =>
            exportBundle(configPath, dir, {
              pages: true,
              extra: [...base, '--prototype=app'],
              name,
            })
          )
        )
        for (const run of [clickable, ...runs])
          expect(run.result.exitCode, outputOf(run.result)).toBe(0)
        const [stateful, again] = runs as [(typeof runs)[0], (typeof runs)[0]]

        await test.step('without =app no Prototype board is written', async () => {
          // THEN: Without =app no Prototype board is written
          const files = await listFiles(clickable.bundleDir)
          expect(files.filter((path) => path.endsWith('/Prototype.dc.html'))).toEqual([])
        })

        await test.step('with =app every page board is the board --prototype draws', async () => {
          // THEN: With =app every page board is the board --prototype draws
          const before = await digestsOf(canvasDirOf(clickable.bundleDir))
          const after = await digestsOf(canvasDirOf(stateful.bundleDir))
          for (const [path, digest] of before) {
            if (path.endsWith('.dc.html')) expect(after.get(path), path).toBe(digest)
          }
        })

        await test.step('the automation-only form is listed as not simulated', async () => {
          // THEN: The automation-only form is listed as not simulated
          const line = outputOf(stateful.result)
            .split('\n')
            .find((candidate) => candidate.includes('report-whale'))
          expect(
            line,
            `the output does not name the automation-only form:\n${outputOf(stateful.result)}`
          ).toBeDefined()
          expect(line).toMatch(/not simulated/i)
        })

        await test.step('submitting it shows its message and changes no row', async () => {
          // THEN: Submitting it shows its message and changes no row
          const canvas = canvasDirOf(stateful.bundleDir)
          const index = await readCanvas(stateful.bundleDir)
          await installDesignComponentHost(canvas)
          await playBoard(
            page,
            join(canvas, index.order.find((file) => file.endsWith('/Prototype.dc.html')) ?? '')
          )
          const berths = () => page.getByRole('table').nth(2).locator('tbody tr').allInnerTexts()
          await page.getByRole('link', { name: 'Fleet' }).first().click()
          const before = await berths()
          // The automation would add a berth; the prototype runs no automation
          await page.getByRole('link', { name: 'Report a whale' }).click()
          await page.getByLabel('Position').fill('47.6N 3.4W')
          await page.getByRole('button', { name: /submit|send|report/i }).click()
          await expect(page.getByText('Sighting sent to the coastguard')).toBeVisible()
          await page.getByRole('link', { name: 'Fleet' }).first().click()
          expect(await berths()).toEqual(before)
        })

        await test.step('the store carries no secret of the seed folder', async () => {
          // THEN: The store carries no secret of the seed folder
          for (const path of await listFiles(stateful.bundleDir)) {
            const text = (await readFile(join(stateful.bundleDir, path))).toString('latin1')
            for (const secret of [SEEDED_RADIO_KEY, SEEDED_ADMIN_PASSWORD]) {
              expect(text.includes(secret), `${path} carries ${secret}`).toBe(false)
            }
          }
        })

        await test.step('two stateful exports are byte-identical', async () => {
          // THEN: Two stateful exports are byte-identical
          // The Play double this test installed on the first export is no file of the bundle
          const played = new Map(
            [...(await digestsOf(stateful.bundleDir))].filter(
              ([path]) => !path.endsWith('support.js')
            )
          )
          expect(await digestsOf(again.bundleDir)).toEqual(played)
        })
      } finally {
        await cleanup()
      }
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test covering the scenarios above, one step per criterion
  // ============================================================================

  test(
    'CLI-DESIGN-SYSTEM-PAGES-EXPORT-REGRESSION: a developer exports the pages of the app beside its design system and finds each one drawn and mapped',
    { tag: ['@regression', '@domain:cli'] },
    async ({ page }) => {
      test.setTimeout(300_000)
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, HARBOUR_DESK)
        const bundleDir = await expectPagesExport(configPath, dir, 'paged')

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-001: without --pages the bundle only lacks the pages', async () => {
          const plain = await exportBundle(configPath, dir, { pages: false, name: 'plain' })
          expect(plain.result.exitCode).toBe(0)
          const plainDigests = await digestsOf(plain.bundleDir)
          const pagedDigests = await digestsOf(bundleDir)
          expect([...plainDigests.keys()].some((path) => path.startsWith('pages/'))).toBe(false)
          for (const [path, digest] of plainDigests) {
            if (path !== 'manifest.json') expect(pagedDigests.get(path)).toBe(digest)
          }
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-002: each page has its drawing, its tree, and the node map', async () => {
          const files = await listFiles(bundleDir)
          for (const page of [DASHBOARD, SETTINGS]) {
            expect(files).toContain(`pages/${page}.page.html`)
            expect(files).toContain(`pages/${page}.tree.json`)
          }
          expect(files).toContain('pages/node-map.json')
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-003: --page exports only the named page', async () => {
          const only = await exportBundle(configPath, dir, {
            pages: true,
            name: 'only',
            extra: ['--page', DASHBOARD],
          })
          expect(only.result.exitCode).toBe(0)
          expect(
            (await listFiles(only.bundleDir)).filter((path) => path.includes(SETTINGS))
          ).toEqual([])
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-004: the drawing stamps the tree ids in order', async () => {
          const tree = await readTree(bundleDir, DASHBOARD)
          const html = await readFile(join(bundleDir, 'pages', `${DASHBOARD}.page.html`), 'utf-8')
          expect(stampedIds(html)).toEqual(flatten(tree.nodes).map((node) => node.id))
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-005: the tree carries layout on tokens and literal copy only', async () => {
          const tree = await readTree(bundleDir, DASHBOARD)
          expect(treeNode(tree, dashboardNode(1)).layout?.gap).toEqual({
            value: '1rem',
            token: 'spacing.4',
          })
          expect(treeNode(tree, dashboardNode(0)).content).toBeUndefined()
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-006: template placements are locked, with provenance', async () => {
          const map = await readNodeMap(bundleDir)
          expect(mapEntry(map, dashboardNode(1, 'children', 0)).provenance?.name).toBe('stat-card')
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-007: islands are drawn from the seed or their empty state', async () => {
          const map = await readNodeMap(bundleDir)
          expect(mapEntry(map, dashboardNode(5)).island).toEqual({ seed: 'synthetic' })
          expect(mapEntry(map, dashboardNode(6)).island).toEqual({ seed: 'empty' })
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-008: the node map keeps expressions, never values', async () => {
          const map = await readNodeMap(bundleDir)
          expect(mapEntry(map, dashboardNode(5)).dataSource).toEqual({ table: 'tickets' })
          const raw = await readFile(join(bundleDir, 'pages', 'node-map.json'), 'utf-8')
          expect(raw).not.toContain('Support overview')
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-009: a second export is byte-identical', async () => {
          const again = await expectPagesExport(configPath, dir, 'again')
          expect([...(await digestsOf(again))]).toEqual([...(await digestsOf(bundleDir))])
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-010: a TypeScript config gets the sidecar manifest', async () => {
          await mkdir(join(dir, 'ts'), { recursive: true })
          const tsConfig = await writeConfig(join(dir, 'ts'), HARBOUR_DESK, 'ts')
          const tsBundle = await expectPagesExport(tsConfig, join(dir, 'ts'))
          const sidecars = decodeOrThrow(pageSidecarsManifestSchema)(
            await readJson(join(tsBundle, 'pages', 'page-sidecars.json'))
          )
          expect(sidecars.pages.map((entry) => entry.page)).toEqual([DASHBOARD, SETTINGS])
          expect(await listFiles(bundleDir)).not.toContain('pages/page-sidecars.json')
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-011: a key used twice on one page is refused', async () => {
          const [dashboard, settings] = HARBOUR_DESK.pages
          await mkdir(join(dir, 'dup'), { recursive: true })
          const duplicatedPath = await writeConfig(join(dir, 'dup'), {
            ...HARBOUR_DESK,
            pages: [
              {
                ...dashboard,
                components: [
                  ...dashboard.components,
                  {
                    type: 'text',
                    key: 'intro',
                    element: 'p',
                    content: 'Tickets older than a week.',
                  },
                ],
              },
              settings,
            ],
          })
          const validated = await captureCliCommand('validate', [duplicatedPath])
          expect(validated.exitCode).toBe(1)
          expect(`${validated.stdout}${validated.stderr}`).toContain('intro')
        })

        await test.step("CLI-DESIGN-SYSTEM-PAGES-EXPORT-012: a placement's slotted components are page nodes with ids", async () => {
          await mkdir(join(dir, 'slotted'), { recursive: true })
          const slottedPath = await writeConfig(join(dir, 'slotted'), SLOTTED_DESK)
          const slottedBundle = await expectPagesExport(slottedPath, join(dir, 'slotted'))
          const tree = await readTree(slottedBundle, SETTINGS)
          const panel = treeNode(tree, settingsNode(0))
          expect(panel.locked).toBe('template')
          expect(panel.children.map((child) => child.id)).toEqual([
            settingsNode(0, 'children', 0),
            settingsNode(0, 'slots', 'actions', 0),
          ])
          expect(treeNode(tree, settingsNode(0, 'children', 0)).locked).toBeUndefined()
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-013: a transparent placement is still a locked template node', async () => {
          await mkdir(join(dir, 'transparent'), { recursive: true })
          const transparentPath = await writeConfig(join(dir, 'transparent'), {
            ...HARBOUR_DESK,
            components: [{ ...HARBOUR_DESK.components[0], render: 'transparent' }],
          })
          const transparentBundle = await expectPagesExport(
            transparentPath,
            join(dir, 'transparent')
          )
          const tree = await readTree(transparentBundle, DASHBOARD)
          expect(treeNode(tree, dashboardNode(1, 'children', 0)).locked).toBe('template')
          const html = await readFile(
            join(transparentBundle, 'pages', `${DASHBOARD}.page.html`),
            'utf-8'
          )
          expect(html).not.toContain('data-component="stat-card"')
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-014: a closed page is drawn as the sample admin sees it', async () => {
          await mkdir(join(dir, 'signed'), { recursive: true })
          const signedPath = await writeConfig(join(dir, 'signed'), SIGNED_IN_DESK)
          const signedBundle = await expectPagesExport(signedPath, join(dir, 'signed'))
          const html = await readFile(join(signedBundle, 'pages', `${SETTINGS}.page.html`), 'utf-8')
          expect(html).toContain('Save changes')
          const dashboard = await readFile(
            join(signedBundle, 'pages', `${DASHBOARD}.page.html`),
            'utf-8'
          )
          expect(dashboard).toContain('Export CSV')
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-015: a code block is stamped like every other node', async () => {
          const signedBundle = join(dir, 'signed', 'design-system')
          const tree = await readTree(signedBundle, DASHBOARD)
          const html = await readFile(
            join(signedBundle, 'pages', `${DASHBOARD}.page.html`),
            'utf-8'
          )
          expect(stampedIds(html)).toContain(dashboardNode(7))
          expect([...stampedIds(html)].sort()).toEqual(
            flatten(tree.nodes)
              .map((node) => node.id)
              .sort()
          )
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-016: every kit-drawn type is stamped on every node', async () => {
          const plain = await exportBundle(configPath, dir, { pages: false, name: 'kit' })
          const manifest = (await readJson(
            join(plain.bundleDir, 'components', 'manifest.json')
          )) as {
            readonly types: readonly { readonly type: string; readonly renders: boolean }[]
          }
          const types = manifest.types
            .filter((entry) => entry.renders)
            .map((entry) => entry.type)
            .filter((type) => kitSpecimenComponent(type) !== undefined)
          await mkdir(join(dir, 'sweep'), { recursive: true })
          const sweepPath = await writeConfig(join(dir, 'sweep'), {
            name: 'specimen-sweep',
            pages: types.map((type) => ({
              name: `kit-${type}`,
              path: `/kit-${type}`,
              components: [kitSpecimenComponent(type)],
            })),
          })
          const sweepBundle = await expectPagesExport(sweepPath, join(dir, 'sweep'))
          const unstamped = await Promise.all(
            types.map(async (type) => {
              const tree = await readTree(sweepBundle, `kit-${type}`)
              const html = await readFile(
                join(sweepBundle, 'pages', `kit-${type}.page.html`),
                'utf-8'
              )
              const stamped = new Set(stampedIds(html))
              return flatten(tree.nodes)
                .map((node) => node.id)
                .filter((id) => !stamped.has(id))
            })
          )
          expect(unstamped.flat()).toEqual([])
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-017: the operator console exports every page', async () => {
          await mkdir(join(dir, 'console'), { recursive: true })
          const consoleConfig = join(process.cwd(), 'src', 'admin', 'app.ts')
          const exported = await exportBundle(consoleConfig, join(dir, 'console'), { pages: true })
          expect(
            exported.result.exitCode,
            `${exported.result.stdout}${exported.result.stderr}`
          ).toBe(0)
          const map = await readNodeMap(exported.bundleDir)
          const files = await listFiles(join(exported.bundleDir, 'pages'))
          for (const page of map.pages) expect(files).toContain(`${page.name}.page.html`)
          expect(await unstampedNodes(exported.bundleDir, map)).toEqual([])
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-018: the console exports the same bytes whatever clock is set', async () => {
          const consoleConfig = join(process.cwd(), 'src', 'admin', 'app.ts')
          const clocked = join(dir, 'console-clocked')
          const result = await captureCliCommand(
            'design-system',
            [consoleConfig, '--format', 'bundle', '--pages', '--output', clocked],
            { timeout: 120_000, env: { SOVRIUM_DEV_CLOCK: '2031-03-14T09:30:00.000Z' } }
          )
          expect(result.exitCode, `${result.stdout}${result.stderr}`).toBe(0)
          const first = await digestsOf(join(dir, 'console', 'design-system'))
          expect([...(await digestsOf(clocked))]).toEqual([...first])
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-022: no console data island is drawn loading', async () => {
          const consoleBundle = join(dir, 'console', 'design-system')
          const map = await readNodeMap(consoleBundle)
          const loading: string[] = []
          for (const entry of map.pages) {
            await page.setContent(
              await readFile(join(consoleBundle, 'pages', `${entry.name}.page.html`), 'utf-8')
            )
            const found = await page.evaluate(
              (markers) =>
                [...document.querySelectorAll('[data-island][data-island-props]')]
                  .filter((island) =>
                    island.getAttribute('data-island-props')?.includes('"dataSource"')
                  )
                  .filter((island) => island.querySelector(markers) !== null)
                  .map((island) => island.getAttribute('data-island') ?? '?'),
              LOADING_MARKERS
            )
            loading.push(...found.map((island) => `${entry.name} (${island})`))
          }
          expect(loading).toEqual([])
        })

        // A second config: the ticket queue, whose table, list and board read
        // one declared table, whose tabs hide a panel, and whose grid is routed
        await mkdir(join(dir, 'queue'), { recursive: true })
        const queuePath = await writeConfig(join(dir, 'queue'), QUEUE_DESK)
        const queueBundle = await expectPagesExport(queuePath, join(dir, 'queue'))
        const queueHtml = join(queueBundle, 'pages', `${QUEUE}.page.html`)

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-019: each tab names the panel it controls, the hidden one too', async () => {
          await page.setContent(await readFile(queueHtml, 'utf-8'))
          const tabList = page.locator(`[data-sovrium-id="${queueNode(3)}"]`).getByRole('tablist')
          await expect(tabList.getByRole('tab')).toHaveText(['Open', 'Closed'])
          const controls = await tabList
            .getByRole('tab', { name: 'Closed' })
            .evaluate((tab) => tab.getAttribute('aria-controls'))
          const panel = page.locator(`[id="${controls}"]`)
          await expect(panel).toHaveAttribute('role', 'tabpanel')
          await expect(panel).toHaveAttribute('data-tab-panel-id', 'closed')
          await expect(panel).toBeHidden()
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-020: a column per field, and the routed grid at a declared table', async () => {
          const fields = QUEUE_DESK.tables[0].fields.map((field) => field.name)
          for (const [file, node] of [
            [queueHtml, queueNode(0)],
            [join(queueBundle, 'pages', `${RECORDS}.page.html`), `${RECORDS}:/components/0`],
          ] as const) {
            await page.setContent(await readFile(file, 'utf-8'))
            const table = page.locator(`[data-sovrium-id="${node}"]`)
            const headings = await table.locator('thead th').allTextContents()
            expect(headings.map((text) => text.trim().toLowerCase())).toEqual(fields)
            expect(await table.locator('tbody tr').count()).toBeGreaterThan(0)
          }
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-021: the list and the board draw the seeded rows', async () => {
          const map = await readNodeMap(queueBundle)
          expect(mapEntry(map, queueNode(1)).island).toEqual({ seed: 'synthetic' })
          expect(mapEntry(map, queueNode(2)).island).toEqual({ seed: 'synthetic' })
          await page.setContent(await readFile(queueHtml, 'utf-8'))
          const title = (
            await page
              .locator(`[data-sovrium-id="${queueNode(0)}"] tbody tr td:first-child`)
              .first()
              .textContent()
          )?.trim()
          expect(title).toBeTruthy()
          for (const node of [queueNode(1), queueNode(2)]) {
            const island = page.locator(`[data-sovrium-id="${node}"]`)
            await expect(island).toContainText(title ?? '')
            await expect(island.locator(LOADING_MARKERS)).toHaveCount(0)
          }
        })

        // A third config: the desk dressed in its own self-hosted faces
        await mkdir(join(dir, 'branded'), { recursive: true })
        await writeBrandFaces(join(dir, 'branded'))
        const brandedBundle = await expectPagesExport(
          await writeConfig(join(dir, 'branded'), BRANDED_DESK),
          join(dir, 'branded')
        )

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-023: self-hosted faces reach the drawings and the canvas, Geist does not', async () => {
          for (const stylesheet of ['pages/pages.css', 'adapters/claude-design/canvas/pages.css']) {
            await expectCarriedFace(brandedBundle, stylesheet, 'Harbour Sans', BRAND_SANS_BYTES)
            await expectCarriedFace(brandedBundle, stylesheet, 'Harbour Mono', BRAND_MONO_BYTES)
          }
          const files = await listFiles(brandedBundle)
          expect(files.filter((path) => /geist/i.test(path))).toEqual([])
        })

        // A fourth config: the masthead, one mark in public/, one deleted, and
        // a hero image hosted by another site
        const remoteHero = 'https://images.harbour-authority.example/berths/hero.avif'
        await mkdir(join(dir, 'marked', 'public', 'brand'), { recursive: true })
        await writeFile(join(dir, 'marked', 'public', 'brand', 'mark-light.svg'), MARK_LIGHT_SVG)
        const marked = await exportBundle(
          await writeConfig(join(dir, 'marked'), {
            ...MARKED_DESK,
            pages: [
              {
                ...MARKED_DESK.pages[0],
                components: [
                  ...MARKED_DESK.pages[0].components,
                  { type: 'image', key: 'hero', props: { src: remoteHero, alt: 'Berth 12' } },
                ],
              },
            ],
          }),
          join(dir, 'marked'),
          { pages: true }
        )
        const markedDrawing = `pages/${MASTHEAD}.page.html`
        const markedHtml = async (path: string) => readFile(join(marked.bundleDir, path), 'utf-8')

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-024: a public image resolves inside the bundle, on the page and on the board', async () => {
          expect(marked.result.exitCode, outputOf(marked.result)).toBe(0)
          const board = posix.relative(
            marked.bundleDir,
            await canvasBoardOf(marked.bundleDir, MASTHEAD)
          )
          for (const drawing of [markedDrawing, board]) {
            const src = drawnImageSrc(await markedHtml(drawing), `${MASTHEAD}:/components/0`)
            const resolved = resolveInBundle(drawing, src ?? '')
            expect(resolved, drawing).toBeDefined()
            expect(await markedHtml(resolved as string)).toBe(MARK_LIGHT_SVG)
          }
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-025: the Figma and Penpot adapters carry the image', async () => {
          const files = await listFiles(marked.bundleDir)
          const figma = await Promise.all(
            files.filter((path) => path.startsWith('adapters/figma/')).map(markedHtml)
          )
          expect(figma).toContain(MARK_LIGHT_SVG)
          const penpot = files.find((path) => path.endsWith('.penpot')) as string
          const entries = readZip(new Uint8Array(await readFile(join(marked.bundleDir, penpot))))
          expect([...entries.values()].map((bytes) => new TextDecoder().decode(bytes))).toContain(
            MARK_LIGHT_SVG
          )
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-026: an https image keeps its address and is never fetched', async () => {
          expect(drawnImageSrc(await markedHtml(markedDrawing), `${MASTHEAD}:/components/3`)).toBe(
            remoteHero
          )
          expect((await listFiles(marked.bundleDir)).some((path) => path.includes('hero'))).toBe(
            false
          )
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-027: a missing public image is named by page and node', async () => {
          const line = outputOf(marked.result)
            .split('\n')
            .find((candidate) => candidate.includes('mark-dark.svg'))
          expect(line).toContain(MASTHEAD)
          expect(line).toContain('/components/1')
        })

        // A fifth config: a notes app embedding its new-note form at h3
        await mkdir(join(dir, 'notes'), { recursive: true })
        const notes = await exportBundle(
          await writeConfig(join(dir, 'notes'), {
            name: 'harbour-notes',
            tables: [
              {
                id: 1,
                name: 'notes',
                fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
            ],
            forms: [
              {
                id: 1,
                name: 'new-note',
                title: 'New note',
                access: { require: 'all' },
                submitTo: { table: 'notes' },
                fields: [{ kind: 'table-field', column: 'title', required: true, label: 'Title' }],
              },
            ],
            pages: [
              {
                name: 'home',
                path: '/',
                components: [{ type: 'form', formRef: 'new-note', props: { headingLevel: 'h3' } }],
              },
            ],
          }),
          join(dir, 'notes'),
          { pages: true }
        )

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-028: a placed form draws its title and body, and leaks no option', async () => {
          expect(notes.result.exitCode, outputOf(notes.result)).toBe(0)
          expect(outputOf(notes.result)).not.toContain('React does not recognize')
          const board = await canvasBoardOf(notes.bundleDir, 'home')
          for (const drawing of [join(notes.bundleDir, 'pages', 'home.page.html'), board]) {
            const html = await readFile(drawing, 'utf-8')
            expect(html, drawing).not.toMatch(/\sheadinglevel=|data-heading-level/i)
            expect(html, drawing).toMatch(/<h3\b[^>]*>\s*New note\s*<\/h3>/)
            expect(html, drawing).toMatch(/<input\b[^>]*name="title"/)
          }
        })

        // A sixth config: an app whose arrival page redirects every session
        await mkdir(join(dir, 'arrival'), { recursive: true })
        const arrival = await exportBundle(
          await writeConfig(join(dir, 'arrival'), {
            name: 'harbour-desk',
            auth: {
              strategies: [{ type: 'emailAndPassword' }],
              landingPath: '/arrivee',
              roles: [{ name: 'admin', defaultLanding: '/home' }],
            },
            pages: [
              {
                name: 'home',
                path: '/home',
                components: [{ type: 'text', content: 'Harbour desk' }],
              },
              {
                name: 'arrivee',
                path: '/arrivee',
                access: { require: 'authenticated', redirectTo: '/login' },
                components: [],
              },
            ],
          }),
          join(dir, 'arrival'),
          { pages: true }
        )

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-031: a redirecting page is skipped and named, the rest written', async () => {
          expect(arrival.result.exitCode, outputOf(arrival.result)).toBe(0)
          const files = await listFiles(arrival.bundleDir)
          expect(files).toContain('pages/home.page.html')
          expect(files.filter((path) => /arrivee/i.test(path))).toEqual([])
          const line = outputOf(arrival.result)
            .split('\n')
            .find((candidate) => candidate.includes('arrivee'))
          expect(line).toContain('/home')
        })

        // A seventh config: a brief of three 600 px bands, and a ledger taller
        // than a board can be
        await mkdir(join(dir, 'tall'), { recursive: true })
        const tall = await exportBundle(
          await writeConfig(join(dir, 'tall'), {
            name: 'harbour-desk',
            pages: [
              {
                name: 'brief',
                path: '/',
                components: [
                  { type: 'text', element: 'h1', content: 'Quarterly brief' },
                  band(0),
                  band(1),
                  band(2),
                ],
              },
              {
                name: 'ledger',
                path: '/ledger',
                components: Array.from({ length: 12 }, (_, index) => ({
                  type: 'container',
                  key: `berth-${index + 1}`,
                  props: { className: 'h-[800px]' },
                  children: [{ type: 'text', element: 'p', content: `Berth ${index + 1}` }],
                })),
              },
            ],
          }),
          join(dir, 'tall'),
          { pages: true }
        )
        const tallCanvas = join(tall.bundleDir, 'adapters', 'claude-design', 'canvas')
        const tallIndex = (await readJson(join(tallCanvas, 'canvas.json'))) as {
          readonly boards: Readonly<
            Record<string, { readonly page: string; readonly w: number; readonly h: number }>
          >
          readonly notes: unknown
        }

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-029: a board is as tall as its page is drawn', async () => {
          expect(tall.result.exitCode, outputOf(tall.result)).toBe(0)
          const [file, board] = Object.entries(tallIndex.boards).find(([file]) =>
            file.startsWith('brief/')
          ) as [string, { readonly w: number; readonly h: number }]
          await page.setViewportSize({ width: board.w, height: 720 })
          await page.goto(`file://${join(tallCanvas, file)}`)
          const drawn = await page.evaluate(() =>
            Math.ceil(document.body.getBoundingClientRect().height)
          )
          expect(Math.abs(board.h - drawn), `${file}: ${board.h} vs ${drawn}`).toBeLessThanOrEqual(
            8
          )
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-030: a page over 8000 px is named and capped with a note', async () => {
          const line = outputOf(tall.result)
            .split('\n')
            .find((candidate) => candidate.includes('ledger') && /\d{4,}/.test(candidate))
          expect(line, outputOf(tall.result)).toBeDefined()
          const ledger = Object.entries(tallIndex.boards).find(([file]) =>
            file.startsWith('ledger/')
          )?.[1]
          expect(ledger?.h).toBe(8000)
          expect(JSON.stringify(tallIndex.notes)).toContain('ledger')
        })

        // The harbour console, drawn from its seed folder at a fixed instant
        const consoleDir = join(dir, 'harbour-console')
        await mkdir(consoleDir, { recursive: true })
        const consoleConfig = await writeConfig(consoleDir, HARBOUR_CONSOLE)
        await writeSeedFolder(consoleDir, HARBOUR_SEED)
        const seedFlags = ['--seed', join(consoleDir, 'seed'), '--now', HARBOUR_NOW]
        const seeded = await exportBundle(consoleConfig, consoleDir, {
          pages: true,
          extra: seedFlags,
          name: 'seeded',
        })
        expect(seeded.result.exitCode, outputOf(seeded.result)).toBe(0)
        const seededFleet = await readFile(
          join(seeded.bundleDir, 'pages', 'fleet.page.html'),
          'utf-8'
        )
        const seededVessel = shownText((await defaultBoardOf(seeded.bundleDir, 'vessel')).html)

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-032: the seeded vessels are drawn, the berths keep the synthetic seed', async () => {
          for (const vessel of SEEDED_VESSELS) expect(shownText(seededFleet)).toContain(vessel)
          const map = await readNodeMap(seeded.bundleDir)
          const islands = Object.fromEntries(
            map.pages
              .flatMap((entry) => entry.nodes)
              .filter((node) => node.key !== undefined && node.island !== undefined)
              .map((node) => [node.key, node.island])
          )
          expect(islands['all-vessels']).toEqual({ seed: 'file', dir: 'seed' })
          expect(islands['berth-list']).toEqual({ seed: 'synthetic' })
          expect(seededVessel).toMatch(/Open incidents\s*2\b/)
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-033: without --seed no seeded value is drawn', async () => {
          const plainConsole = await expectPagesExport(consoleConfig, consoleDir, 'unseeded')
          const fleet = await readFile(join(plainConsole, 'pages', 'fleet.page.html'), 'utf-8')
          for (const vessel of SEEDED_VESSELS) expect(fleet).not.toContain(vessel)
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-034: a secret is drawn as the specimen and is in no file', async () => {
          expect(seededVessel).toMatch(/Radio key\s*••••••••/)
          for (const path of await listFiles(seeded.bundleDir)) {
            const text = (await readFile(join(seeded.bundleDir, path))).toString('latin1')
            for (const secret of [SEEDED_RADIO_KEY, SEEDED_ADMIN_PASSWORD]) {
              expect(text.includes(secret), `${path} carries ${secret}`).toBe(false)
            }
          }
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-035: a flag that names nothing is refused and writes nothing', async () => {
          const refused = await exportBundle(consoleConfig, consoleDir, {
            pages: true,
            extra: ['--seed', join(consoleDir, 'missing-seed')],
            name: 'refused',
          })
          expect(refused.result.exitCode).toBe(1)
          expect(outputOf(refused.result)).toContain('missing-seed')
          expect(await listFiles(refused.bundleDir).catch(() => [])).toEqual([])
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-036: one board per seeded vessel, titled with it', async () => {
          const boards = (await boardsOfPage(seeded.bundleDir, 'vessel')).filter(
            (board) => board.state === undefined || board.state.startsWith('record=')
          )
          expect(boards).toHaveLength(3)
          for (const vessel of SEEDED_VESSELS) {
            expect(
              boards.some((board) => board.entry.title.includes(vessel)),
              vessel
            ).toBe(true)
          }
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-037: drawn as the seeded admin, auth and system rows from the folder', async () => {
          expect(shownText(seededFleet)).toContain('On watch: Ada Martin')
          const account = await readFile(
            join(seeded.bundleDir, 'pages', 'account.page.html'),
            'utf-8'
          )
          expect(shownText(account)).toContain('CI deploy')
          const device = await readFile(
            join(seeded.bundleDir, 'pages', 'device.page.html'),
            'utf-8'
          )
          expect(shownText(device)).toContain('WDJB-MJHT')
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-038: relative times read against --now, byte-identical twice', async () => {
          expect(seededVessel).toMatch(/Last seen\s*(?:1 day ago|yesterday)/i)
          const again = await exportBundle(consoleConfig, consoleDir, {
            pages: true,
            extra: seedFlags,
            name: 'seeded-again',
          })
          expect(await digestsOf(again.bundleDir)).toEqual(await digestsOf(seeded.bundleDir))
        })

        // The same console, with a board per state
        const stated = await exportBundle(consoleConfig, consoleDir, {
          pages: true,
          extra: [
            ...seedFlags,
            '--state',
            'vessel:tab=history',
            '--state',
            'fleet:theme=dark',
            '--state',
            'fleet:width=390',
            '--state',
            'vessel:role=*',
            '--state',
            'fleet:data=loading',
            '--state',
            'ledger:page=403',
            '--state',
            'vessel:form.log-call=refused',
          ],
          name: 'stated',
        })
        expect(stated.result.exitCode, outputOf(stated.result)).toBe(0)

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-039: the default board draws the default branches, the node map its state', async () => {
          expect(seededVessel).toContain('Hull and crew details')
          expect(seededVessel).not.toContain('Voyage history')
          expect(seededVessel).toContain('This vessel is adrift.')
          expect(seededVessel).not.toContain('This vessel is moored.')
          const vessel = (await readNodeMap(seeded.bundleDir)).pages.find(
            (entry) => entry.name === 'vessel'
          )
          expect(vessel?.boards?.[0]?.state).toEqual(
            expect.objectContaining({ tab: 'details', role: 'admin' })
          )
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-040: a query state draws its branch under the default board', async () => {
          const history = await stateBoardOf(stated.bundleDir, 'vessel', 'tab=history')
          const base = await defaultBoardOf(stated.bundleDir, 'vessel')
          expect(shownText(history.html)).toContain('Voyage history')
          expect(shownText(history.html)).not.toContain('Hull and crew details')
          expect(history.entry.x).toBe(base.entry.x)
          expect(history.entry.y).toBeGreaterThan(base.entry.y + base.entry.h)
          expect(base.html).toBe((await defaultBoardOf(seeded.bundleDir, 'vessel')).html)
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-041: a dark board and a folded phone board', async () => {
          const dark = await stateBoardOf(stated.bundleDir, 'fleet', 'theme=dark')
          expect(dark.html).toMatch(/data-sovrium-page="fleet"[^>]*/)
          expect(/<div class="dark bg-background/.test(dark.html)).toBe(true)
          const phone = await stateBoardOf(stated.bundleDir, 'fleet', 'width=390')
          expect(phone.entry.w).toBe(390)
          await page.setViewportSize({ width: 390, height: 844 })
          await page.goto(`file://${join(canvasDirOf(stated.bundleDir), phone.file)}`)
          expect(
            await page.evaluate(() => document.documentElement.scrollWidth)
          ).toBeLessThanOrEqual(390)
          await expect(page.getByRole('link', { name: 'Account' })).toBeHidden()
          await page.setViewportSize({ width: 1280, height: 720 })
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-042: a board per role, and a loading board', async () => {
          const skipper = await stateBoardOf(stated.bundleDir, 'vessel', 'role=skipper')
          expect(shownText(skipper.html)).not.toContain('Harbour master tools')
          expect(skipper.entry.title).toContain('skipper')
          const loading = await stateBoardOf(stated.bundleDir, 'fleet', 'data=loading')
          await page.setContent(loading.html)
          expect(await page.locator(LOADING_MARKERS).count()).toBeGreaterThan(0)
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-043: a refused reader meets the not-found page, a refused form its alert', async () => {
          const refused = shownText(
            (await stateBoardOf(stated.bundleDir, 'ledger', 'page=403')).html
          )
          expect(refused).toContain('No such berth in this harbour')
          expect(refused).not.toContain('Harbour dues ledger')
          const form = (await stateBoardOf(stated.bundleDir, 'vessel', 'form.log-call=refused'))
            .html
          expect(/<form\b[\s\S]*?<\/form>/.exec(form)?.[0]).toMatch(/role="alert"/)
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-047: boards mount the bundle, carry no stamp, and sit in section rows', async () => {
          const fleet = await defaultBoardOf(seeded.bundleDir, 'fleet')
          expect(fleet.html).toMatch(
            /<x-import\b[^>]*component-from-global-scope="HarbourConsole\.Button"[^>]*variant="outline"/
          )
          expect(fleet.html).not.toContain('data-sovrium-export')
          const index = await readCanvas(seeded.bundleDir)
          expect(index.pages).toHaveLength(4)
          expect(fleet.entry.title).toBe('Fleet')
          expect((await defaultBoardOf(seeded.bundleDir, 'vessel')).entry.y).toBe(fleet.entry.y)
        })

        // The same console as a clickable prototype
        const clickable = await exportBundle(consoleConfig, consoleDir, {
          pages: true,
          extra: [...seedFlags, '--prototype'],
          name: 'clickable',
        })
        expect(clickable.result.exitCode, outputOf(clickable.result)).toBe(0)
        const clickableCanvas = canvasDirOf(clickable.bundleDir)
        const clickableFleet = await defaultBoardOf(clickable.bundleDir, 'fleet')

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-044: links lead board to board, and no form posts', async () => {
          const account = await defaultBoardOf(clickable.bundleDir, 'account')
          expect(clickableFleet.html).toContain(
            `href="${posix.relative(posix.dirname(clickableFleet.file), account.file)}"`
          )
          expect(clickableFleet.entry.is_interactive).toBe(true)
          const vessel = (await defaultBoardOf(clickable.bundleDir, 'vessel')).html
          expect(vessel).not.toMatch(/<form\b[^>]*\smethod="post"/i)
        })

        await installDesignComponentHost(clickableCanvas)

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-045: in Play the grid pages through the drawn rows', async () => {
          await playBoard(page, join(clickableCanvas, clickableFleet.file))
          const rows = page.getByRole('table').first().locator('tbody tr')
          await expect(rows).toHaveCount(2)
          await page.getByRole('button', { name: /next/i }).first().click()
          await expect(rows).toHaveCount(1)
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-046: in Play a form shows its message in place', async () => {
          const whale = join(
            clickableCanvas,
            (await defaultBoardOf(clickable.bundleDir, 'whale')).file
          )
          await playBoard(page, whale)
          await page.getByLabel('Position').fill('47.6N 3.4W')
          await page.getByRole('button', { name: /submit|send|report/i }).click()
          await expect(page.getByText('Sighting sent to the coastguard')).toBeVisible()
          expect(page.url()).toBe(`file://${whale}`)
        })

        // The same console as a stateful prototype
        const stateful = await exportBundle(consoleConfig, consoleDir, {
          pages: true,
          extra: [...seedFlags, '--prototype=app'],
          name: 'stateful',
        })
        expect(stateful.result.exitCode, outputOf(stateful.result)).toBe(0)
        const statefulCanvas = canvasDirOf(stateful.bundleDir)
        const prototypeBoard = (await readCanvas(stateful.bundleDir)).order.find((file) =>
          file.endsWith('/Prototype.dc.html')
        )

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-048: a vessel registered on one view is listed on the fleet view', async () => {
          expect(prototypeBoard, 'the canvas has no Prototype board').toBeDefined()
          await installDesignComponentHost(statefulCanvas)
          await playBoard(page, join(statefulCanvas, prototypeBoard as string))
          await page.getByRole('link', { name: 'Register a vessel' }).click()
          await page.getByLabel('Name').fill('Orbit')
          await page.getByRole('button', { name: /submit|register|save/i }).click()
          await expect(page.getByRole('heading', { level: 1 })).toHaveText('Orbit')
          await page.getByRole('link', { name: 'Fleet' }).first().click()
          await page.getByPlaceholder('Search vessels').fill('Orbit')
          await expect(page.getByRole('table').first().locator('tbody tr')).toHaveCount(1)
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-EXPORT-049: the page boards are the --prototype boards, the automation form not simulated', async () => {
          const line = outputOf(stateful.result)
            .split('\n')
            .find((candidate) => candidate.includes('report-whale'))
          expect(line).toMatch(/not simulated/i)
          const fleetBoard = await defaultBoardOf(stateful.bundleDir, 'fleet')
          expect(fleetBoard.html).toBe(clickableFleet.html)
        })
      } finally {
        await cleanup()
      }
    }
  )
})
