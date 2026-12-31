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
import { designSystemBundleManifestSchema } from '@/domain/models/api/admin/design-system/bundle-manifest'
import {
  pageDesignTreeSchema,
  type PageDesignTreeNode,
} from '@/domain/models/api/admin/design-system/page-design-tree'
import { readZip } from '@/specs/admin/design-system/_bundle'
import {
  DASHBOARD,
  HARBOUR_DESK,
  QUEUE,
  QUEUE_DESK,
  RECORDS,
  SETTINGS,
  allLayersOf,
  dashboardNode,
  expectPageReport,
  expectPagesExport,
  importPages,
  listFiles,
  queueNode,
  readFigmaPage,
  readJson,
  reportPage,
  scratch,
  writeConfig,
} from './_design-system-pages'

/**
 * E2E Tests for the page adapters of the design-system bundle
 *
 * Source: docs/user-stories/as-developer/cli/design-system-pages-adapters.md
 *
 * With `--pages`, the bundle carries each page in the file a design tool
 * opens: a Claude Design canvas project, a Penpot file, and the page document
 * the Sovrium Figma plugin reads. Each is a projection of the bundle's design
 * tree, and each has a parse half the page import uses.
 *
 * ─── WHAT IS PINNED ────────────────────────────────────────────────────────
 *
 * The Figma page document is Sovrium's own format and is decoded with its
 * contract (`adapter-figma-pages.ts`). The canvas project and the Penpot file
 * are third-party formats, pinned under `ADAPTER_CONTRACTS`. Where a test
 * below names a field of one of them, a `DEPENDS ON THE PINNED FIXTURE`
 * comment says which, and the fixture wins over this file when they disagree:
 * the assertion is then corrected to the fixture, never the fixture to the
 * assertion.
 *
 * - Claude Design canvas: `canvas.json` at `v: 3` with `pages` and `boards`
 *   keyed by board file, and boards rooted at `<x-dc>`, are read off the
 *   canvases this repository already generates
 *   (`docs/user-stories/template-apps/canvas/project/`). How the project names
 *   its design-system project is not, and is marked.
 * - Penpot: the archive layout, the plugin data key and the flex layout field
 *   names are all marked.
 *
 * CLI only, no server, no network.
 *
 * Decision: ADR-022 amendment A13.
 */

/** Where the third-party formats are pinned, one folder per provider and version. */
const ADAPTER_CONTRACTS = join('scripts', 'baselines', 'design-system-adapters')
/** DEPENDS ON THE PINNED FIXTURE: the canvas project and Penpot folders. */
const CANVAS_CONTRACT = join(ADAPTER_CONTRACTS, 'claude-design-canvas')
const PENPOT_CONTRACT = join(ADAPTER_CONTRACTS, 'penpot')

/** The page formats the import detects, which every refusal must name. */
const PAGE_FORMATS = ['claude-design', 'figma', 'penpot']

/** Where each page adapter lives inside a bundle. */
const canvasDir = (bundleDir: string): string =>
  join(bundleDir, 'adapters', 'claude-design', 'canvas')
const penpotFile = (bundleDir: string): string =>
  join(bundleDir, 'adapters', 'penpot', `${HARBOUR_DESK.name}.penpot`)

/** Every node id of a page's design tree, in drawing order. */
const treeIdsOf = async (bundleDir: string, page: string): Promise<readonly string[]> => {
  const tree = decodeOrThrow(pageDesignTreeSchema)(
    await readJson(join(bundleDir, 'pages', `${page}.tree.json`))
  )
  const walk = (nodes: readonly PageDesignTreeNode[]): readonly string[] =>
    nodes.flatMap((node) => [node.id, ...walk(node.children)])
  return walk(tree.nodes)
}

/** The canvas index, read loosely: only the fields the repository's canvases show. */
interface CanvasIndex {
  readonly v: number
  readonly pages: readonly { readonly id: string; readonly name: string }[]
  readonly boards: Readonly<Record<string, { readonly page: string }>>
  readonly designSystems: readonly unknown[]
}

/** The board file of a page, from the canvas index: the first board in the page's folder. */
const boardOf = (index: CanvasIndex, page: string): string => {
  const entry = Object.entries(index.boards).find(([file]) => file.startsWith(`${page}/`))
  expect(entry, `the canvas has no board for ${page}`).toBeDefined()
  return (entry as [string, unknown])[0]
}

/** The `data-sovrium-id` values of an HTML document, in document order. */
const stampedIds = (html: string): readonly string[] =>
  [...html.matchAll(/data-sovrium-id="([^"]+)"/g)].map((match) => match[1] ?? '')

/**
 * Move one stamped element before another inside a board, as a designer's
 * drag would, without running the board's scripts: the DOM is parsed with a
 * DOMParser in the browser and serialised back.
 */
const moveBefore = async (
  page: Page,
  html: string,
  moving: string,
  before: string
): Promise<string> =>
  page.evaluate(
    ({ source, movingId, beforeId }) => {
      const doc = new DOMParser().parseFromString(source, 'text/html')
      const moved = doc.querySelector(`[data-sovrium-id="${movingId}"]`)
      const anchor = doc.querySelector(`[data-sovrium-id="${beforeId}"]`)
      if (moved === null || anchor === null) throw new Error('a stamped element is missing')
      anchor.before(moved)
      return `<!doctype html>\n${doc.documentElement.outerHTML}`
    },
    { source: html, movingId: moving, beforeId: before }
  )

/** Every JSON document inside a Penpot archive, parsed. */
const penpotDocuments = (archive: ReadonlyMap<string, Uint8Array>): readonly unknown[] =>
  [...archive]
    .filter(([name]) => name.endsWith('.json'))
    .map(([, bytes]) => JSON.parse(new TextDecoder().decode(bytes)) as unknown)

/** Every object of a JSON value, at any depth. */
const objectsOf = (value: unknown): readonly Record<string, unknown>[] => {
  if (Array.isArray(value)) return value.flatMap(objectsOf)
  if (typeof value !== 'object' || value === null) return []
  const record = value as Record<string, unknown>
  return [record, ...Object.values(record).flatMap(objectsOf)]
}

/** Every token path of a DTCG document, dotted. */
const tokenPathsOf = (node: unknown, prefix: readonly string[] = []): readonly string[] => {
  if (typeof node !== 'object' || node === null) return []
  const record = node as Record<string, unknown>
  if ('$value' in record) return [prefix.join('.')]
  return Object.entries(record)
    .filter(([key]) => !key.startsWith('$'))
    .flatMap(([key, child]) => tokenPathsOf(child, [...prefix, key]))
}

/**
 * Whether a bundle file is a page file a designer edits: the boards, the canvas
 * index, the Figma documents and the Penpot shapes. A compiled stylesheet is
 * not one. Every Tailwind build holds the CSS `visibility` property and the
 * `fadeIn` keyframes, which are the stylesheet's own words and not a Sovrium
 * rule or interaction, so a `.css` file is left out.
 */
const isPageFile = (path: string): boolean => !path.endsWith('.css')

/**
 * The two attributes a Claude Design board names a link's in-app target with
 * (`data-sovrium-href`, `data-sovrium-page`): the one place a page path may
 * appear in a page adapter file.
 */
const LINK_TARGET_ATTRIBUTES = /\sdata-sovrium-(?:href|page)="[^"]*"/g

/**
 * The rule attributes a Claude Design board carries (DEC-817): a node's
 * binding, visibility rule, data source and form reference, as the config's
 * own JSON, so an agent editing the canvas can change what a page does. Only a
 * canvas board carries them; a Figma or Penpot file carries none.
 */
const CANVAS_RULE_ATTRIBUTES = /\sdata-sovrium-(?:bind|visible|source|form)="[^"]*"/g

/** A page adapter file's text, less the attributes it may carry by design. */
const withoutCarriedAttributes = (path: string, text: string): string => {
  const unlinked = text.replaceAll(LINK_TARGET_ATTRIBUTES, '')
  return path.endsWith('.dc.html') ? unlinked.replaceAll(CANVAS_RULE_ATTRIBUTES, '') : unlinked
}

/** The text of every page adapter file of a bundle, the Penpot archive's entries included. */
const pageAdapterTexts = async (
  bundleDir: string
): Promise<readonly { readonly path: string; readonly text: string }[]> => {
  const canvas = (await listFiles(canvasDir(bundleDir))).map((path) =>
    join(canvasDir(bundleDir), path)
  )
  const figma = (await listFiles(join(bundleDir, 'adapters', 'figma', 'pages'))).map((path) =>
    join(bundleDir, 'adapters', 'figma', 'pages', path)
  )
  const files = await Promise.all(
    [...canvas, ...figma]
      .filter(isPageFile)
      .map(async (path) => ({ path, text: await readFile(path, 'utf-8') }))
  )
  const archive = readZip(new Uint8Array(await readFile(penpotFile(bundleDir))))
  const entries = [...archive]
    .filter(([name]) => isPageFile(name))
    .map(([name, bytes]) => ({
      path: `${penpotFile(bundleDir)}!${name}`,
      text: new TextDecoder().decode(bytes),
    }))
  return [...files, ...entries]
}

test.describe('US-CLI-DESIGN-SYSTEM-PAGES-ADAPTERS: page adapters of the design-system bundle', () => {
  test(
    'CLI-DESIGN-SYSTEM-PAGES-ADAPTERS-001: the Claude Design canvas project holds one board per page beside a version 3 canvas index naming the design-system project, each board offline and stamped with node ids',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The support desk exported with its pages
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, HARBOUR_DESK)

        // WHEN: The bundle is exported with its pages
        const bundleDir = await expectPagesExport(configPath, dir)

        // THEN: The canvas index is at version 3 and lists both pages' boards,
        // in page order, each canvas page holding a section of the app
        // (CLI-DESIGN-SYSTEM-PAGES-EXPORT-047)
        const index = (await readJson(join(canvasDir(bundleDir), 'canvas.json'))) as CanvasIndex
        expect(index.v).toBe(3)
        expect(index.pages.length).toBeGreaterThan(0)
        expect([DASHBOARD, SETTINGS].map((page) => boardOf(index, page))).toEqual(
          [DASHBOARD, SETTINGS]
            .map((page) => boardOf(index, page))
            .toSorted(
              (a, b) => Object.keys(index.boards).indexOf(a) - Object.keys(index.boards).indexOf(b)
            )
        )

        // AND: It names the design-system project its boards are drawn with.
        // DEPENDS ON THE PINNED FIXTURE (CANVAS_CONTRACT): the shape of a
        // `designSystems` entry; this asserts only that there is one.
        expect(index.designSystems.length).toBeGreaterThan(0)
        expect(CANVAS_CONTRACT).toContain('claude-design-canvas')

        for (const page of [DASHBOARD, SETTINGS]) {
          // AND: Each board is a canvas board stamping exactly its page's
          // node ids, in drawing order
          const board = await readFile(join(canvasDir(bundleDir), boardOf(index, page)), 'utf-8')
          expect(board).toContain('<x-dc>')
          expect(stampedIds(board)).toEqual(await treeIdsOf(bundleDir, page))

          // AND: It loads nothing from the network
          expect(board).not.toMatch(/(?:src|href)\s*=\s*["']https?:/)
          expect(board).not.toMatch(/@import\s+url\(\s*["']?https?:/)
        }

        // AND: Every canvas file is listed in the manifest as an adapter file
        const manifest = decodeOrThrow(designSystemBundleManifestSchema)(
          await readJson(join(bundleDir, 'manifest.json'))
        )
        for (const path of await listFiles(canvasDir(bundleDir))) {
          const entry = manifest.files.find(
            (file) => file.path === `adapters/claude-design/canvas/${path}`
          )
          expect(entry?.role, `${path} is not listed as an adapter file`).toBe('adapter')
        }
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-ADAPTERS-002: an edited Claude Design board is read back, a reordered pair of nodes being a move',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: The dashboard board, where a designer drags the "Resolved today"
      // card in front of the "Open tickets" card
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, HARBOUR_DESK)
        const bundleDir = await expectPagesExport(configPath, dir)
        const index = (await readJson(join(canvasDir(bundleDir), 'canvas.json'))) as CanvasIndex
        const boardPath = join(canvasDir(bundleDir), boardOf(index, DASHBOARD))
        const edited = await moveBefore(
          page,
          await readFile(boardPath, 'utf-8'),
          dashboardNode(1, 'children', 1),
          dashboardNode(1, 'children', 0)
        )
        await writeFile(boardPath, edited, 'utf-8')

        // WHEN: The canvas project is read back, in a dry run
        const report = await expectPageReport(canvasDir(bundleDir), configPath)

        // THEN: It was read as a Claude Design canvas, detected rather than told
        expect(report.source).toMatchObject({ format: 'claude-design', forced: false })

        // AND: The two cards changed places, and nothing else changed
        const dashboard = reportPage(report, DASHBOARD)
        expect(dashboard.moved).toContainEqual({
          node: dashboardNode(1, 'children', 1),
          to: dashboardNode(1, 'children', 0),
        })
        expect(dashboard.changes).toEqual([])
        expect(dashboard.added).toEqual([])
        expect(dashboard.removed).toEqual([])
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-ADAPTERS-003: the Penpot file holds one page per exported page, a frame per node tagged with its node id and type, and flex layout on containers',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The support desk exported with its pages
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, HARBOUR_DESK)
        const bundleDir = await expectPagesExport(configPath, dir)

        // WHEN: The Penpot file is opened as the archive it is
        const archive = readZip(new Uint8Array(await readFile(penpotFile(bundleDir))))
        const objects = penpotDocuments(archive).flatMap(objectsOf)
        expect(PENPOT_CONTRACT).toContain('penpot')

        // THEN: There is one Penpot page per exported page.
        // DEPENDS ON THE PINNED FIXTURE (PENPOT_CONTRACT): a page record
        // (`files/<file>/pages/<page>.json`) carries the page's name and no
        // objects; its shapes are entries of their own, each naming its page
        // by `pageId` (binfile v3 writes the page with `:objects` dissoc'd).
        for (const name of [DASHBOARD, SETTINGS]) {
          const records = objects.filter(
            (object) =>
              object['name'] === name &&
              typeof object['id'] === 'string' &&
              !('type' in object) &&
              objects.some((shape) => shape['pageId'] === object['id'])
          )
          expect(
            new Set(records.map((record) => record['id'])).size,
            `not exactly one Penpot page is named ${name}`
          ).toBe(1)
        }

        // AND: Every node of the dashboard is one shape tagged with its id and
        // type. DEPENDS ON THE PINNED FIXTURE: the plugin data lives under
        // `pluginData.sovrium` on a shape.
        const tagged = objects.flatMap((object) => {
          const data = (object['pluginData'] as Record<string, unknown> | undefined)?.['sovrium']
          return typeof data === 'object' && data !== null
            ? [{ shape: object, tag: data as { id?: string; type?: string } }]
            : []
        })
        for (const id of await treeIdsOf(bundleDir, DASHBOARD)) {
          expect(
            tagged.filter((entry) => entry.tag.id === id),
            `${id} is not exactly one tagged shape`
          ).toHaveLength(1)
        }
        const kpiRow = tagged.find((entry) => entry.tag.id === dashboardNode(1))
        expect(kpiRow?.tag.type).toBe('flex')

        // AND: The KPI row is a flex frame, row direction, gap and padding in px.
        // DEPENDS ON THE PINNED FIXTURE: the layout field names.
        expect(kpiRow?.shape).toMatchObject({
          type: 'frame',
          layout: 'flex',
          layoutFlexDir: 'row',
          layoutGap: { columnGap: 16 },
          layoutPadding: { p1: 24, p2: 24, p3: 24, p4: 24 },
        })
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-ADAPTERS-004: the Figma page document holds one board per breakpoint, auto-layout computed in px, and variables bound by name to the Figma token files',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The support desk exported with its pages: the KPI row sets a
      // base gap of 1rem and an md gap of 2rem, both on the spacing scale
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, HARBOUR_DESK)
        const bundleDir = await expectPagesExport(configPath, dir)

        // WHEN: The dashboard's Figma page document is decoded with its contract
        const document = await readFigmaPage(bundleDir, DASHBOARD)

        // THEN: It points at the two Figma token files, and draws the page at
        // the base width and at md, the one breakpoint its layout uses
        expect(document.variables).toEqual(['light.tokens.json', 'dark.tokens.json'])
        expect(document.boards.map((board) => board.breakpoint)).toEqual(['base', 'md'])

        // AND: Every node is tagged on the base board
        const baseLayers = allLayersOf({
          ...document,
          boards: document.boards.filter((board) => board.breakpoint === 'base'),
        })
        expect(
          baseLayers.flatMap((layer) => (layer.sovrium?.id ? [layer.sovrium.id] : []))
        ).toEqual(await treeIdsOf(bundleDir, DASHBOARD))

        // AND: The KPI row's auto-layout is computed in px and bound to the
        // spacing variables, at the base and at md
        const kpiRowOn = (breakpoint: string) =>
          allLayersOf({
            ...document,
            boards: document.boards.filter((board) => board.breakpoint === breakpoint),
          }).find((layer) => layer.sovrium?.id === dashboardNode(1))
        expect(kpiRowOn('base')).toMatchObject({
          nodeType: 'FRAME',
          layoutMode: 'HORIZONTAL',
          itemSpacing: 16,
          paddingTop: 24,
          paddingRight: 24,
          paddingBottom: 24,
          paddingLeft: 24,
          boundVariables: { itemSpacing: 'spacing/4' },
        })
        expect(kpiRowOn('md')).toMatchObject({
          itemSpacing: 32,
          boundVariables: { itemSpacing: 'spacing/8' },
        })

        // AND: Every variable a layer binds is a token of the Figma token files,
        // by the name Figma gives it
        const lightPaths = new Set(
          tokenPathsOf(await readJson(join(bundleDir, 'adapters', 'figma', 'light.tokens.json')))
        )
        for (const layer of allLayersOf(document)) {
          for (const variable of Object.values(layer.boundVariables ?? {})) {
            expect(lightPaths.has(variable.replaceAll('/', '.')), `${variable} is no token`).toBe(
              true
            )
          }
        }

        // AND: A page with no breakpoint layout gets its base board only
        const settings = await readFigmaPage(bundleDir, SETTINGS)
        expect(settings.boards.map((board) => board.breakpoint)).toEqual(['base'])
      } finally {
        await cleanup()
      }
    }
  )

  test(
    "CLI-DESIGN-SYSTEM-PAGES-ADAPTERS-005: no adapter page file carries a binding expression, a visibility rule, a data source, a translation key or a page path, save a board link's in-app target and the rules a canvas board carries in its data-sovrium attributes",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A dashboard whose nodes carry a binding, a translation key, a
      // data source, a visibility rule and an interaction, at a page path, and
      // a settings page that links back to that path
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, {
          ...HARBOUR_DESK,
          pages: [
            HARBOUR_DESK.pages[0],
            {
              ...HARBOUR_DESK.pages[1],
              components: [
                ...HARBOUR_DESK.pages[1].components,
                {
                  type: 'link',
                  props: { href: '/dashboard' },
                  children: ['Back to the dashboard'],
                },
              ],
            },
          ],
        })

        // WHEN: The bundle is exported with its pages
        const bundleDir = await expectPagesExport(configPath, dir)

        // THEN: The node map holds them (the control: the export did read them)
        const map = await readFile(join(bundleDir, 'pages', 'node-map.json'), 'utf-8')
        for (const held of ['$currentUser.name', '$t:dashboard.title', '"tickets"', 'fadeIn']) {
          expect(map).toContain(held)
        }

        // AND: The settings board names the link's in-app target where a board
        // names one, its link target attributes (the control for the next check)
        const index = (await readJson(join(canvasDir(bundleDir), 'canvas.json'))) as CanvasIndex
        const settingsBoard = await readFile(
          join(canvasDir(bundleDir), boardOf(index, SETTINGS)),
          'utf-8'
        )
        expect(settingsBoard).toContain('data-sovrium-href="/dashboard"')
        expect(settingsBoard).toContain(`data-sovrium-page="${DASHBOARD}"`)

        // AND: Not one page adapter file of any tool carries any of them, so
        // no design tool holds anything Sovrium-specific to change. A link's
        // in-app target is the one place a page path may appear: in those two
        // attributes of a board, and nowhere else (not in text, not in another
        // attribute, not in a Figma or Penpot file)
        const texts = await pageAdapterTexts(bundleDir)
        expect(texts.length).toBeGreaterThan(2)
        for (const { path, text: drawn } of texts) {
          const text = withoutCarriedAttributes(path, drawn)
          for (const forbidden of [
            '$currentUser',
            '$t:',
            'dataSource',
            'visibility',
            '"roles"',
            'fadeIn',
            '"/dashboard"',
            'Today at the support desk',
          ]) {
            expect(text.includes(forbidden), `${path} carries ${forbidden}`).toBe(false)
          }
        }
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-ADAPTERS-006: each page format is detected without --from, an input matching none is refused naming the three, and --from settles an ambiguous one',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The support desk exported with its pages, unedited
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, HARBOUR_DESK)
        const bundleDir = await expectPagesExport(configPath, dir)

        // WHEN: Each tool's file is read back without --from
        // THEN: Each is detected as its own tool, and reports no change
        const sources = [
          { path: canvasDir(bundleDir), format: 'claude-design' },
          { path: penpotFile(bundleDir), format: 'penpot' },
          {
            path: join(bundleDir, 'adapters', 'figma', 'pages', `${DASHBOARD}.figma.json`),
            format: 'figma',
          },
        ] as const
        for (const source of sources) {
          const report = await expectPageReport(source.path, configPath)
          expect(report.source).toMatchObject({ format: source.format, forced: false })
          expect(reportPage(report, DASHBOARD).changes).toEqual([])
        }

        // WHEN: A file that is no page drawing at all is given
        const notes = join(dir, 'notes.json')
        await writeFile(notes, JSON.stringify({ meeting: 'Design review', attendees: 4 }), 'utf-8')
        const none = await importPages(notes, configPath)

        // THEN: It is refused naming the three page formats, and nothing is written
        expect(none.exitCode).toBe(1)
        for (const format of PAGE_FORMATS) expect(none.stderr).toContain(format)

        // WHEN: The whole bundle folder is given, which holds all three tools' files
        const ambiguous = await importPages(bundleDir, configPath)

        // THEN: It is refused naming the candidates and the flag that settles it
        expect(ambiguous.exitCode).toBe(1)
        for (const format of PAGE_FORMATS) expect(ambiguous.stderr).toContain(format)
        expect(ambiguous.stderr).toContain('--from')

        // WHEN: --from names one of them
        const settled = await expectPageReport(bundleDir, configPath, ['--from', 'penpot'])

        // THEN: That one is read, and the report says it was chosen, not detected
        expect(settled.source).toMatchObject({ format: 'penpot', forced: true })
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-ADAPTERS-007: a Claude Design board link leads nowhere but names its target inside the app, by address and by page, and never an outside address',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: The ticket queue, linking to the records of one table, to the
      // Sovrium documentation and to its own views
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, QUEUE_DESK)

        // WHEN: The bundle is exported with its pages
        const bundleDir = await expectPagesExport(configPath, dir)
        const index = (await readJson(join(canvasDir(bundleDir), 'canvas.json'))) as CanvasIndex
        const boardPath = join(canvasDir(bundleDir), boardOf(index, QUEUE))
        await page.setContent(await readFile(boardPath, 'utf-8'))

        // THEN: The link to a page of the app leads nowhere on the board, and
        // names the address it leads to and the page that address draws
        const toRecords = page.locator(`[data-sovrium-id="${queueNode(4)}"]`)
        await expect(toRecords).toHaveAttribute('href', '#')
        await expect(toRecords).toHaveAttribute('data-sovrium-href', '/records/tickets')
        await expect(toRecords).toHaveAttribute('data-sovrium-page', RECORDS)

        // AND: The link to another site keeps no trace of its address
        const toDocs = page.locator(`[data-sovrium-id="${queueNode(5)}"]`)
        await expect(toDocs).toHaveAttribute('href', '#')
        await expect(toDocs).not.toHaveAttribute('data-sovrium-href', /.*/)
        await expect(toDocs).not.toHaveAttribute('data-sovrium-page', /.*/)

        // AND: The link to a fragment of the page keeps its fragment
        await expect(page.locator(`[data-sovrium-id="${queueNode(6)}"]`)).toHaveAttribute(
          'href',
          '#views'
        )

        // AND: No attribute of any board holds a network address (a namespace
        // declaration names a vocabulary, never a resource, and is not one)
        for (const board of Object.keys(index.boards)) {
          const html = await readFile(join(canvasDir(bundleDir), board), 'utf-8')
          const network = [...html.matchAll(/\s([\w:-]+)="\s*((?:https?:)?\/\/[^"]*)"/gi)]
            .filter((match) => !(match[1] ?? '').startsWith('xmlns'))
            .map((match) => `${match[1]}="${match[2]}"`)
          expect(network, board).toEqual([])
        }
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
    'CLI-DESIGN-SYSTEM-PAGES-ADAPTERS-REGRESSION: a developer exports the pages and finds each design tool file ready to open and to read back',
    { tag: ['@regression', '@domain:cli'] },
    async ({ page }) => {
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, HARBOUR_DESK)
        const bundleDir = await expectPagesExport(configPath, dir)
        const index = (await readJson(join(canvasDir(bundleDir), 'canvas.json'))) as CanvasIndex

        await test.step('CLI-DESIGN-SYSTEM-PAGES-ADAPTERS-001: the canvas project has a stamped board per page', async () => {
          expect(index.v).toBe(3)
          const board = await readFile(
            join(canvasDir(bundleDir), boardOf(index, DASHBOARD)),
            'utf-8'
          )
          expect(stampedIds(board)).toEqual(await treeIdsOf(bundleDir, DASHBOARD))
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-ADAPTERS-003: the Penpot file tags every node', async () => {
          const archive = readZip(new Uint8Array(await readFile(penpotFile(bundleDir))))
          const text = penpotDocuments(archive)
            .map((document) => JSON.stringify(document))
            .join('\n')
          for (const id of await treeIdsOf(bundleDir, DASHBOARD)) expect(text).toContain(id)
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-ADAPTERS-004: the Figma page document draws base and md', async () => {
          const document = await readFigmaPage(bundleDir, DASHBOARD)
          expect(document.boards.map((board) => board.breakpoint)).toEqual(['base', 'md'])
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-ADAPTERS-005: no page adapter carries a binding or a rule', async () => {
          for (const { path, text: drawn } of await pageAdapterTexts(bundleDir)) {
            const text = withoutCarriedAttributes(path, drawn)
            expect(text.includes('$currentUser'), path).toBe(false)
            expect(text.includes('visibility'), path).toBe(false)
          }
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-ADAPTERS-006: each format is detected, and the bundle folder needs --from', async () => {
          const report = await expectPageReport(penpotFile(bundleDir), configPath)
          expect(report.source.format).toBe('penpot')
          expect((await importPages(bundleDir, configPath)).exitCode).toBe(1)
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-ADAPTERS-002: a reordered board reads back as a move', async () => {
          const boardPath = join(canvasDir(bundleDir), boardOf(index, DASHBOARD))
          await writeFile(
            boardPath,
            await moveBefore(
              page,
              await readFile(boardPath, 'utf-8'),
              dashboardNode(1, 'children', 1),
              dashboardNode(1, 'children', 0)
            ),
            'utf-8'
          )
          const report = await expectPageReport(canvasDir(bundleDir), configPath)
          expect(reportPage(report, DASHBOARD).moved).toContainEqual({
            node: dashboardNode(1, 'children', 1),
            to: dashboardNode(1, 'children', 0),
          })
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-ADAPTERS-007: a board link names its target in the app, never an outside one', async () => {
          // A second config: the ticket queue, whose links lead in and out of the app
          await mkdir(join(dir, 'queue'), { recursive: true })
          const queuePath = await writeConfig(join(dir, 'queue'), QUEUE_DESK)
          const queueBundle = await expectPagesExport(queuePath, join(dir, 'queue'))
          const queueIndex = (await readJson(
            join(canvasDir(queueBundle), 'canvas.json')
          )) as CanvasIndex
          await page.setContent(
            await readFile(join(canvasDir(queueBundle), boardOf(queueIndex, QUEUE)), 'utf-8')
          )
          const toRecords = page.locator(`[data-sovrium-id="${queueNode(4)}"]`)
          await expect(toRecords).toHaveAttribute('href', '#')
          await expect(toRecords).toHaveAttribute('data-sovrium-page', RECORDS)
          await expect(page.locator(`[data-sovrium-id="${queueNode(5)}"]`)).not.toHaveAttribute(
            'data-sovrium-href',
            /.*/
          )
        })
      } finally {
        await cleanup()
      }
    }
  )
})
