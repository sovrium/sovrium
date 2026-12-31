/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import { captureCliCommand } from '@/specs/fixtures/cli'
import {
  DASHBOARD,
  HARBOUR_DESK,
  SETTINGS,
  SIGNED_IN_DESK,
  SLOTTED_DESK,
  START_COMMAND,
  boardOf,
  dashboardEntryOf,
  dashboardNode,
  editFigmaPage,
  editStampedBoard,
  expectPageReport,
  expectPagesExport,
  figmaPagePath,
  importPages,
  keysOf,
  listFiles,
  type MutableNode,
  layerOf,
  nodeByKey,
  parentListOf,
  readJson,
  reportPage,
  scratch,
  settingsNode,
  sha256Of,
  writeConfig,
} from './_design-system-pages'
import {
  HARBOUR_CONSOLE,
  HARBOUR_NOW,
  HARBOUR_SEED,
  defaultBoardOf,
  stateBoardOf,
  writeSeedFolder,
} from './_design-system-pages-console'
import type { PageImportReport } from '@/domain/models/api/admin/design-system/page-import-report'

/**
 * E2E Tests for `sovrium design-system import --pages`
 *
 * Source: docs/user-stories/as-developer/cli/design-system-pages-import.md
 *
 * The page import reads what Claude Design, Figma or Penpot made of the
 * bundle's pages, rebuilds each page's component tree against the node map it
 * recomputes from the config, and prints the change or writes the config. It
 * may change a page's structure, variants, sizes, layout on the token scale and
 * literal copy; it keeps every binding, rule, translation, page setting and
 * template, and reports what it refused.
 *
 * ─── EDITS ARE MADE ON THE FIGMA PAGE DOCUMENT ─────────────────────────────
 *
 * Every rule below is a property of the merge, not of a tool, so one tool
 * proves it. The edits are made on the Figma page document, the one tool
 * format Sovrium defines end to end (the Sovrium plugin writes it back), and
 * `editFigmaPage` re-validates each edited document against its contract so a
 * spec can never hand the import a document the plugin could not have
 * written. The structure of a page — order, moves, deletions, additions — is
 * read from the base board; a breakpoint board contributes its layout only.
 * The null round trip (`-001`) runs all three tools, and `-012` and `-020`
 * use the Claude Design canvas, whose boards carry the page's title and both
 * pages at once.
 *
 * CLI only, no server, no network.
 *
 * Decision: ADR-022 amendment A13.
 */

/** The dashboard's Figma page document inside a bundle. */
const dashboardFigma = (bundleDir: string): string => figmaPagePath(bundleDir, DASHBOARD)

/** The Claude Design canvas project inside a bundle. */
const canvasDir = (bundleDir: string): string =>
  join(bundleDir, 'adapters', 'claude-design', 'canvas')

/** The page of {@link SPACED_SENTENCE}. */
const SENTENCE_PAGE = 'home'

/** The path id of one span of the sentence on {@link SENTENCE_PAGE}. */
const sentenceNode = (span: number): string => `${SENTENCE_PAGE}:/components/0/children/${span}`

/**
 * A studio's home page whose one sentence is three literal spans: the space
 * between "accompanied" and the bold count, and the one before "this year",
 * belong to the literals, so they are the page's content and not markup.
 */
const SPACED_SENTENCE = {
  name: 'atelier-lumen',
  pages: [
    {
      name: SENTENCE_PAGE,
      path: '/',
      components: [
        {
          type: 'text',
          element: 'p',
          children: [
            { type: 'text', element: 'span', content: 'accompanied ' },
            {
              type: 'text',
              element: 'span',
              content: '70 clients',
              props: { className: 'font-semibold' },
            },
            { type: 'text', element: 'span', content: ' this year' },
          ],
        },
      ],
    },
  ],
}

/** The help notes a settings page passes whole, as one json input. */
const HELP_NOTES = [
  { type: 'text', element: 'p', content: 'Saved changes apply to every agent.' },
  { type: 'text', element: 'p', content: 'Ask an admin to change the desk name.' },
]

/** A settings page placing a `help-notes` template whose notes are one json input. */
const NOTES_DESK = {
  ...HARBOUR_DESK,
  components: [
    ...HARBOUR_DESK.components,
    {
      name: 'help-notes',
      type: 'container',
      inputs: { notes: { kind: 'json', required: true } },
      children: '$notes',
    },
  ],
  pages: [
    HARBOUR_DESK.pages[0],
    {
      name: SETTINGS,
      path: '/settings',
      components: [
        { type: 'text', element: 'h1', content: 'Settings' },
        { component: 'help-notes', key: 'settings-help', vars: { notes: HELP_NOTES } },
      ],
    },
  ],
}

/** The support desk in English and French: the dashboard title is translated in both. */
const BILINGUAL_DESK = {
  ...HARBOUR_DESK,
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
    ],
    translations: {
      en: { 'dashboard.title': 'Support overview' },
      fr: { 'dashboard.title': 'Vue d’ensemble' },
    },
  },
}

/** A settings page placing a `desk-shell` template that takes its body class and heading as text. */
const SHELL_DESK = {
  ...HARBOUR_DESK,
  components: [
    ...HARBOUR_DESK.components,
    {
      name: 'desk-shell',
      type: 'container',
      inputs: { bodyClass: { kind: 'text', required: true }, heading: { kind: 'text' } },
      props: { className: '$bodyClass' },
      children: [{ type: 'text', element: 'h1', content: '$heading' }],
    },
  ],
  pages: [
    HARBOUR_DESK.pages[0],
    {
      name: SETTINGS,
      path: '/settings',
      components: [
        {
          component: 'desk-shell',
          key: 'settings-shell',
          vars: { bodyClass: 'flex flex-col gap-6 p-4 max-w-5xl', heading: 'Settings' },
        },
      ],
    },
  ],
}

/** The comment a team wrote above the settings page of {@link COMMENTED_DESK_YAML}. */
const SETTINGS_COMMENT = '  # Settings: owned by ops, keep the wording.'

/**
 * A support desk written by hand in YAML, the way a team keeps one: a header
 * comment, a comment above each page, comments between and beside nodes, and
 * strings quoted where the author chose to quote them. The dashboard's `intro`
 * (node 1) is the text a designer rewrites.
 */
const COMMENTED_DESK_YAML = `# Harbour desk: the support team console. Owner: ops@harbour.example
name: harbour-desk

pages:
  # The landing page every agent opens first.
  - name: dashboard
    path: /dashboard
    components:
      # Signed off by the support lead; keep the quotes.
      - type: text
        key: page-title
        element: h1
        content: 'Support overview'
      - type: text
        key: intro
        element: p
        content: Every open ticket, newest first.
      - type: button
        key: export-csv
        variant: outline # the quiet one, never the primary
        children:
          - 'Export CSV'
${SETTINGS_COMMENT}
  - name: settings
    path: '/settings'
    components:
      # The heading the ops team signed off.
      - type: text
        element: h1
        content: 'Settings'
`

/** The bytes of a file, hashed, to prove a write wrote nothing. */
const digestOf = async (path: string): Promise<string> => sha256Of(await readFile(path))

/** Export the support desk with its pages into a fresh scratch directory. */
async function exportDesk(extension: 'json' | 'yaml' | 'ts' = 'json'): Promise<{
  readonly dir: string
  readonly configPath: string
  readonly bundleDir: string
  readonly cleanup: () => Promise<void>
}> {
  const { dir, cleanup } = await scratch()
  const configPath = await writeConfig(dir, HARBOUR_DESK, extension)
  const bundleDir = await expectPagesExport(configPath, dir)
  return { dir, configPath, bundleDir, cleanup }
}

/** Every layer under a layer, depth first. */
const layersUnder = (layer: MutableNode): readonly MutableNode[] =>
  layer.children.flatMap((child) => [child, ...layersUnder(child)])

/** Assert a report page holds no change of any kind. */
const expectUnchanged = (report: PageImportReport, page: string): void => {
  const entry = reportPage(report, page)
  expect(entry.moved).toEqual([])
  expect(entry.added).toEqual([])
  expect(entry.removed).toEqual([])
  expect(entry.changes).toEqual([])
  expect(entry.offScale).toEqual([])
  expect(entry.refused).toEqual([])
  expect(entry.translations).toEqual([])
}

/**
 * The canvas board file of a page: the one its root names, at its default
 * state. Read from the board, never from the canvas page the board sits on,
 * which names a section once boards are grouped by section.
 */
const canvasBoardPath = async (bundleDir: string, page: string): Promise<string> =>
  join(canvasDir(bundleDir), (await defaultBoardOf(bundleDir, page)).file)

/** Replace the text of one stamped element of a board, without running its scripts. */
const setStampedText = async (page: Page, html: string, id: string, text: string) =>
  page.evaluate(
    ({ source, target, value }) => {
      const doc = new DOMParser().parseFromString(source, 'text/html')
      const element = doc.querySelector(`[data-sovrium-id="${target}"]`)
      if (element === null) throw new Error(`no element is stamped ${target}`)
      element.textContent = value
      return `<!doctype html>\n${doc.documentElement.outerHTML}`
    },
    { source: html, target: id, value: text }
  )

/**
 * The support desk with two colour tokens of its own and a `lead` type step,
 * so a colour or a type size drawn on a board can be matched to a token by
 * value: `muted` is `#f1f3f5` and `primary` `#3b5bdb` in the light theme the
 * boards are drawn in, and `lead` is set at 1.25rem.
 */
const TOKEN_DESK = {
  ...HARBOUR_DESK,
  design: {
    ...HARBOUR_DESK.design,
    colors: { primary: '#3b5bdb', muted: '#f1f3f5' },
    typeScale: { steps: { lead: { size: '1.25rem', lineHeight: 1.5 } } },
  },
}

/** The dashboard's text output: its lines up to the settings page's heading. */
const dashboardLinesOf = (stdout: string): string => {
  const end = stdout.indexOf(`\n${SETTINGS}\n`)
  return end === -1 ? stdout : stdout.slice(0, end)
}

/** Every entry of a report page that names a node, whatever list it sits in. */
const namedEntriesOf = (
  report: PageImportReport,
  name: string,
  node: string
): readonly unknown[] => {
  const entry = reportPage(report, name)
  return [
    ...entry.changes,
    ...entry.offScale,
    ...entry.refused,
    ...entry.ignored,
    ...(entry.conflicts ?? []),
  ].filter((candidate) => (candidate as { node: string }).node === node)
}

/**
 * A TypeScript support desk built the way a team builds one: the footer comes
 * from a helper in another module, the open count is computed, and the intro
 * is a literal of the module that owns the page. Node 1 is the intro, node 2
 * the computed count, node 3 the helper's footer.
 */
const LITERAL_DESK_TS = `import { deskFooter } from './shell'

const OPEN_COUNT = 42

export default {
  name: 'harbour-desk',
  pages: [
    {
      name: 'dashboard',
      path: '/dashboard',
      components: [
        { type: 'text', key: 'page-title', element: 'h1', content: 'Support overview' },
        { type: 'text', key: 'intro', element: 'p', content: 'Every open ticket, newest first.' },
        { type: 'text', key: 'open-count', element: 'p', content: \`\${OPEN_COUNT} tickets are open\` },
        deskFooter(),
      ],
    },
  ],
}
`

/** The helper module of {@link LITERAL_DESK_TS}: the footer every desk page ends on. */
const DESK_SHELL_TS = `/** The footer every desk page ends on. */
export const deskFooter = () => ({
  type: 'text',
  key: 'desk-footer',
  element: 'p',
  content: 'Harbour desk support runs around the clock.',
})
`

/** The 1-based line of the first line of a source holding a text. */
const lineOf = (source: string, text: string): number =>
  source.split('\n').findIndex((line) => line.includes(text)) + 1

/** Write {@link LITERAL_DESK_TS} and its helper into a directory, and export it. */
async function exportLiteralDesk(dir: string): Promise<{
  readonly configPath: string
  readonly shellPath: string
  readonly bundleDir: string
}> {
  const configPath = join(dir, 'app.ts')
  const shellPath = join(dir, 'shell.ts')
  await writeFile(configPath, LITERAL_DESK_TS, 'utf-8')
  await writeFile(shellPath, DESK_SHELL_TS, 'utf-8')
  const bundleDir = await expectPagesExport(configPath, dir)
  return { configPath, shellPath, bundleDir }
}

/**
 * A new board written into a canvas the way a designer adds one: a copy of
 * the settings board whose root names `page`, carrying `rootAttributes`, and
 * whose main holds `mainHtml` (kit nodes, unstamped since they are new). The
 * board is listed in `canvas.json` as Claude Design lists a board.
 */
async function addCanvasBoard(
  page: Page,
  bundleDir: string,
  options: {
    readonly file: string
    readonly page: string
    readonly rootAttributes?: Readonly<Record<string, string>>
    readonly mainHtml: string
  }
): Promise<void> {
  const settings = await readFile(await canvasBoardPath(bundleDir, SETTINGS), 'utf-8')
  const board = await page.evaluate(
    ({ source, name, attributes, main }) => {
      const doc = new DOMParser().parseFromString(source, 'text/html')
      const root = doc.querySelector('[data-sovrium-page]')
      if (root === null) throw new Error('the settings board carries no root')
      root.setAttribute('data-sovrium-page', name)
      for (const [attribute, value] of Object.entries(attributes)) {
        root.setAttribute(attribute, value)
      }
      const body = root.querySelector('main')
      if (body === null) throw new Error('the settings board draws no main')
      body.innerHTML = main
      return `<!doctype html>\n${doc.documentElement.outerHTML}`
    },
    {
      source: settings,
      name: options.page,
      attributes: options.rootAttributes ?? {},
      main: options.mainHtml,
    }
  )
  await mkdir(join(canvasDir(bundleDir), options.file, '..'), { recursive: true })
  await writeFile(join(canvasDir(bundleDir), options.file), board, 'utf-8')
  const indexPath = join(canvasDir(bundleDir), 'canvas.json')
  const index = (await readJson(indexPath)) as {
    boards: Record<string, unknown>
    order: string[]
  }
  await writeFile(
    indexPath,
    JSON.stringify({
      ...index,
      boards: { ...index.boards, [options.file]: { page: 'public', title: options.page } },
      order: [...index.order, options.file],
    })
  )
}

test.describe('US-CLI-DESIGN-SYSTEM-PAGES-IMPORT: sovrium design-system import --pages', () => {
  test(
    'CLI-DESIGN-SYSTEM-PAGES-IMPORT-001: an export imported back unedited from Claude Design, Figma or Penpot reports no change and writes zero bytes',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The support desk exported with its pages, nobody having touched it
      const { configPath, bundleDir, cleanup } = await exportDesk()
      try {
        const before = await digestOf(configPath)
        const sources = [
          canvasDir(bundleDir),
          join(bundleDir, 'adapters', 'penpot', `${HARBOUR_DESK.name}.penpot`),
          dashboardFigma(bundleDir),
        ]

        for (const source of sources) {
          // WHEN: Each tool's file is read back in a dry run
          const report = await expectPageReport(source, configPath)

          // THEN: Every page it holds reports no change, and no template was imported
          for (const page of report.pages) expectUnchanged(report, page.name)
          expect(report.pages.map((page) => page.name)).toContain(DASHBOARD)
          expect(report.templates.imported).toBe(false)

          // WHEN: It is written
          const written = await expectPageReport(source, configPath, ['--write'])

          // THEN: Zero bytes change, and the config is byte for byte what it was
          expect(written.written?.bytes).toBe(0)
          expect(await digestOf(configPath)).toBe(before)
        }
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-IMPORT-002: a drawn node is matched by key first and by path only when its type is the same, a different type at that path being a removal and an addition',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An export, after which the developer adds a maintenance notice
      // at the top of the dashboard — every node below it moves down one place
      const { configPath, bundleDir, cleanup } = await exportDesk()
      try {
        const [dashboard, settings] = HARBOUR_DESK.pages
        const notice = {
          type: 'text',
          element: 'p',
          content: 'Maintenance window tonight at 22:00.',
        }
        await writeConfig(join(configPath, '..'), {
          ...HARBOUR_DESK,
          pages: [{ ...dashboard, components: [notice, ...dashboard.components] }, settings],
        })

        // AND: The designer, working on the drawing made before that, rewrites
        // the intro, which the drawing still tags at its old place
        await editFigmaPage(bundleDir, DASHBOARD, (document) => {
          layerOf(boardOf(document, 'base'), dashboardNode(3)).characters =
            'All open tickets, oldest first.'
        })

        // WHEN: The drawing is written back
        const report = await expectPageReport(dashboardFigma(bundleDir), configPath, ['--write'])

        // THEN: The intro was found by its key at its new place, and only it changed
        expect(reportPage(report, DASHBOARD).changes).toEqual([
          {
            node: dashboardNode(4),
            property: 'content',
            before: 'Every open ticket, newest first.',
            after: 'All open tickets, oldest first.',
          },
        ])
        const entry = await dashboardEntryOf(configPath)
        expect(nodeByKey(entry.components, 'intro')?.['content']).toBe(
          'All open tickets, oldest first.'
        )

        // AND: The notice the designer never saw is kept, and the button now at
        // the intro's old place is untouched
        expect(reportPage(report, DASHBOARD).removed).toEqual([])
        expect(entry.components[0]).toEqual(notice)
        expect(nodeByKey(entry.components, 'export-csv')?.['children']).toEqual(['Export CSV'])

        // WHEN: On the settings page, whose nodes have no key, the designer swaps
        // the save button for a badge instance
        await editFigmaPage(bundleDir, SETTINGS, (document) => {
          const layer = layerOf(boardOf(document, 'base'), `${SETTINGS}:/components/1`)
          layer.sovrium = { id: `${SETTINGS}:/components/1`, type: 'badge' }
          layer.componentProperties = {}
        })
        const swapped = await expectPageReport(figmaPagePath(bundleDir, SETTINGS), configPath)

        // THEN: A path match of another type is not that node edited: the button
        // is removed and a badge added in its place
        const settingsReport = reportPage(swapped, SETTINGS)
        expect(settingsReport.removed).toEqual([`${SETTINGS}:/components/1`])
        expect(settingsReport.added).toEqual([{ node: `${SETTINGS}:/components/1`, type: 'badge' }])
        expect(settingsReport.changes).toEqual([])
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-IMPORT-003: a node moved or reordered within its page is written as a move and keeps its bindings',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The designer puts "Resolved today" before "Open tickets", and
      // drags the bound greeting into the KPI row, after the two cards
      const { configPath, bundleDir, cleanup } = await exportDesk()
      try {
        await editFigmaPage(bundleDir, DASHBOARD, (document) => {
          const base = boardOf(document, 'base')
          const row = layerOf(base, dashboardNode(1))
          row.children.reverse()
          const { list, index } = parentListOf(base, dashboardNode(4))
          const [welcome] = list.splice(index, 1)
          if (welcome !== undefined) row.children.push(welcome)
        })

        // WHEN: The drawing is written back
        const report = await expectPageReport(dashboardFigma(bundleDir), configPath, ['--write'])

        // THEN: Both are moves, reported from where each was to where it is
        const moved = reportPage(report, DASHBOARD).moved
        expect(moved).toContainEqual({
          node: dashboardNode(1, 'children', 1),
          to: dashboardNode(1, 'children', 0),
        })
        expect(moved).toContainEqual({
          node: dashboardNode(4),
          to: dashboardNode(1, 'children', 2),
        })

        // AND: The config holds the new order, and the greeting keeps its binding
        const entry = await dashboardEntryOf(configPath)
        const row = nodeByKey(entry.components, 'kpi-row')
        expect(keysOf([row])).toEqual(['kpi-row', 'kpi-resolved', 'kpi-open', 'welcome'])
        expect(nodeByKey(entry.components, 'welcome')?.['content']).toBe(
          'Welcome back, $currentUser.name'
        )
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-IMPORT-004: a node deleted in the drawing is removed from the page',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The designer deletes the intro paragraph
      const { configPath, bundleDir, cleanup } = await exportDesk()
      try {
        await editFigmaPage(bundleDir, DASHBOARD, (document) => {
          const { list, index } = parentListOf(boardOf(document, 'base'), dashboardNode(3))
          list.splice(index, 1)
        })

        // WHEN: The drawing is written back
        const report = await expectPageReport(dashboardFigma(bundleDir), configPath, ['--write'])

        // THEN: The intro is reported removed and is gone from the page, and
        // every other keyed node is still there
        expect(reportPage(report, DASHBOARD).removed).toEqual([dashboardNode(3)])
        const entry = await dashboardEntryOf(configPath)
        expect(nodeByKey(entry.components, 'intro')).toBeUndefined()
        for (const key of ['page-title', 'kpi-row', 'export-csv', 'welcome', 'ticket-grid']) {
          expect(nodeByKey(entry.components, key), `${key} was lost`).toBeDefined()
        }
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-IMPORT-005: a changed variant and size are written',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The designer makes the export button destructive and large
      const { configPath, bundleDir, cleanup } = await exportDesk()
      try {
        await editFigmaPage(bundleDir, DASHBOARD, (document) => {
          layerOf(boardOf(document, 'base'), dashboardNode(2)).componentProperties = {
            variant: 'destructive',
            size: 'lg',
          }
        })

        // WHEN: The drawing is written back
        const report = await expectPageReport(dashboardFigma(bundleDir), configPath, ['--write'])

        // THEN: Both are reported as changes, and both are written
        expect(reportPage(report, DASHBOARD).changes).toEqual([
          { node: dashboardNode(2), property: 'size', before: 'sm', after: 'lg' },
          { node: dashboardNode(2), property: 'variant', before: 'outline', after: 'destructive' },
        ])
        const button = nodeByKey((await dashboardEntryOf(configPath)).components, 'export-csv')
        expect(button).toMatchObject({ variant: 'destructive', size: 'lg' })
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-IMPORT-006: a container layout change on the token scale is written as its utility, at the base and at a breakpoint',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The designer widens the KPI row's gap to 24px at the base and to
      // 48px on the md board, rebinding each to its spacing variable
      const { configPath, bundleDir, cleanup } = await exportDesk()
      try {
        await editFigmaPage(bundleDir, DASHBOARD, (document) => {
          Object.assign(layerOf(boardOf(document, 'base'), dashboardNode(1)), {
            itemSpacing: 24,
            boundVariables: { itemSpacing: 'spacing/6' },
          })
          Object.assign(layerOf(boardOf(document, 'md'), dashboardNode(1)), {
            itemSpacing: 48,
            boundVariables: { itemSpacing: 'spacing/12' },
          })
        })

        // WHEN: The drawing is written back
        const report = await expectPageReport(dashboardFigma(bundleDir), configPath, ['--write'])

        // THEN: Both are reported, in the tree's units
        expect(reportPage(report, DASHBOARD).changes).toEqual([
          { node: dashboardNode(1), property: 'layout.gap', before: '1rem', after: '1.5rem' },
          { node: dashboardNode(1), property: 'responsive.md.gap', before: '2rem', after: '3rem' },
        ])

        // AND: Each is written as the utility of its token, replacing the old one,
        // the other utilities left as they were
        const row = nodeByKey((await dashboardEntryOf(configPath)).components, 'kpi-row') as {
          props: { className: string }
          responsive: { md: { props: { className: string } } }
        }
        expect(row.props.className.split(' ')).toEqual(['flex', 'flex-row', 'gap-6', 'p-6'])
        expect(row.responsive.md.props.className.split(' ')).toEqual([
          'flex',
          'flex-row',
          'gap-12',
          'p-6',
        ])
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-IMPORT-007: a value off the token scale is reported with the nearest token and never written',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The designer nudges the KPI row's padding to 13px, a value on no
      // spacing step, without binding it to a variable
      const { configPath, bundleDir, cleanup } = await exportDesk()
      try {
        const before = await digestOf(configPath)
        await editFigmaPage(bundleDir, DASHBOARD, (document) => {
          Object.assign(layerOf(boardOf(document, 'base'), dashboardNode(1)), {
            paddingTop: 13,
            paddingRight: 13,
            paddingBottom: 13,
            paddingLeft: 13,
          })
        })

        // WHEN: The drawing is written back
        const report = await expectPageReport(dashboardFigma(bundleDir), configPath, ['--write'])

        // THEN: It is reported off the scale, with the step a designer can snap
        // to, and it is not a change
        expect(reportPage(report, DASHBOARD).offScale).toEqual([
          {
            node: dashboardNode(1),
            property: 'layout.padding',
            value: '13px',
            nearestToken: 'spacing.3',
          },
        ])
        expect(reportPage(report, DASHBOARD).changes).toEqual([])

        // AND: Nothing was rounded into the config: it is byte for byte what it was
        expect(report.written?.bytes).toBe(0)
        expect(await digestOf(configPath)).toBe(before)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-IMPORT-008: a changed literal content is written',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The designer rewrites the intro
      const { configPath, bundleDir, cleanup } = await exportDesk()
      try {
        await editFigmaPage(bundleDir, DASHBOARD, (document) => {
          layerOf(boardOf(document, 'base'), dashboardNode(3)).characters =
            'All open tickets, oldest first.'
        })

        // WHEN: The drawing is written back
        const report = await expectPageReport(dashboardFigma(bundleDir), configPath, ['--write'])

        // THEN: The rewrite is reported and written, and the intro keeps its
        // entrance animation, which the drawing never held
        expect(reportPage(report, DASHBOARD).changes).toEqual([
          {
            node: dashboardNode(3),
            property: 'content',
            before: 'Every open ticket, newest first.',
            after: 'All open tickets, oldest first.',
          },
        ])
        expect(nodeByKey((await dashboardEntryOf(configPath)).components, 'intro')).toMatchObject({
          content: 'All open tickets, oldest first.',
          interactions: { entrance: { animation: 'fadeIn' } },
        })
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-IMPORT-009: a new kit node is added unbound and reported, and a layer that is no kit component is refused',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: After the intro, the designer adds a kit button and draws a
      // rectangle as a placeholder illustration
      const { configPath, bundleDir, cleanup } = await exportDesk()
      try {
        await editFigmaPage(bundleDir, DASHBOARD, (document) => {
          const base = boardOf(document, 'base')
          const { list, index } = parentListOf(base, dashboardNode(3))
          list.splice(
            index + 1,
            0,
            {
              name: 'Button',
              nodeType: 'INSTANCE',
              sovrium: { type: 'button' },
              componentProperties: { variant: 'secondary', size: 'sm' },
              children: [
                { name: 'label', nodeType: 'TEXT', characters: 'Assign to me', children: [] },
              ],
            },
            { name: 'Hero illustration', nodeType: 'RECTANGLE', width: 320, children: [] }
          )
        })

        // WHEN: The drawing is written back
        const report = await expectPageReport(dashboardFigma(bundleDir), configPath, ['--write'])

        // THEN: The button is added where it was drawn, and the rectangle is
        // refused by name, never approximated into a component
        const dashboard = reportPage(report, DASHBOARD)
        expect(dashboard.added).toEqual([{ node: dashboardNode(4), type: 'button' }])
        expect(dashboard.refused).toHaveLength(1)
        expect(dashboard.refused[0]?.code).toBe('NOT_A_KIT_COMPONENT')
        expect(dashboard.refused[0]?.reason).toContain('Hero illustration')

        // AND: The new button is in the config, unbound, with its variant, size
        // and label, and nothing stands for the rectangle
        const entry = await dashboardEntryOf(configPath)
        const added = entry.components[4]
        expect(added).toEqual({
          type: 'button',
          variant: 'secondary',
          size: 'sm',
          children: ['Assign to me'],
        })
        expect(entry.components).toHaveLength(HARBOUR_DESK.pages[0].components.length + 1)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-IMPORT-010: an edit to text a binding fills is refused and the binding is kept',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The designer overwrites the drawn greeting with a sample name
      const { configPath, bundleDir, cleanup } = await exportDesk()
      try {
        const before = await digestOf(configPath)
        await editFigmaPage(bundleDir, DASHBOARD, (document) => {
          layerOf(boardOf(document, 'base'), dashboardNode(4)).characters = 'Welcome back, Ada'
        })

        // WHEN: The drawing is written back
        const report = await expectPageReport(dashboardFigma(bundleDir), configPath, ['--write'])

        // THEN: The edit is refused for what it is, and the binding is untouched
        expect(reportPage(report, DASHBOARD).refused).toEqual([
          expect.objectContaining({ node: dashboardNode(4), code: 'BINDING_EDIT' }),
        ])
        expect(reportPage(report, DASHBOARD).changes).toEqual([])
        expect(await digestOf(configPath)).toBe(before)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-IMPORT-011: a change to translated copy is reported as a translation change against its key, and the page records no change and keeps the key, never the drawn text',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // What `-027` proves is the write of the default language's entry (DEC-786).
      // What this criterion holds is the page: the change is reported against its
      // key, and the page itself keeps the key.

      // GIVEN: The designer retitles the dashboard, whose title is translated
      const { configPath, bundleDir, cleanup } = await exportDesk()
      try {
        await editFigmaPage(bundleDir, DASHBOARD, (document) => {
          layerOf(boardOf(document, 'base'), dashboardNode(0)).characters = 'At a glance'
        })

        // WHEN: The drawing is written back
        const report = await expectPageReport(dashboardFigma(bundleDir), configPath, ['--write'])

        // THEN: It is reported as a translation change, with its key and both texts
        expect(reportPage(report, DASHBOARD).translations).toEqual([
          expect.objectContaining({
            node: dashboardNode(0),
            key: '$t:dashboard.title',
            before: 'Support overview',
            after: 'At a glance',
          }),
        ])

        // AND: The page records no change, and still names the key rather than
        // the text the designer drew
        expect(reportPage(report, DASHBOARD).changes).toEqual([])
        const entry = await dashboardEntryOf(configPath)
        expect(nodeByKey(entry.components, 'page-title')?.['content']).toBe('$t:dashboard.title')
      } finally {
        await cleanup()
      }
    }
  )

  test.fixme(
    'CLI-DESIGN-SYSTEM-PAGES-IMPORT-012: the page path and meta are kept, and an edit to them is refused',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: In the Claude Design canvas, the designer retitles the dashboard
      // board's document. A board's document title is `<page> · <app>`, the
      // label the canvas lists it under, and NOT the page's `meta.title`: a
      // meta title may be a `$t:` key, which no adapter file may carry
      // (PAGES-ADAPTERS-005), and the canvas needs the app beside the page to
      // tell two projects' boards apart. Retitling it is still a page settings
      // edit, compared with the title an unedited export wrote.
      const { configPath, bundleDir, cleanup } = await exportDesk()
      try {
        const before = await digestOf(configPath)
        const boardPath = await canvasBoardPath(bundleDir, DASHBOARD)
        const board = await readFile(boardPath, 'utf-8')
        expect(board).toContain('<title>dashboard · harbour-desk</title>')
        await writeFile(
          boardPath,
          board.replace('<title>dashboard · harbour-desk</title>', '<title>Harbour ops</title>'),
          'utf-8'
        )

        // WHEN: The canvas is written back
        const report = await expectPageReport(canvasDir(bundleDir), configPath, ['--write'])

        // THEN: The edit is refused as a page settings edit, naming the field
        expect(reportPage(report, DASHBOARD).refused).toEqual([
          expect.objectContaining({ node: `${DASHBOARD}:/meta/title`, code: 'PAGE_SETTINGS_EDIT' }),
        ])

        // AND: The page's path and meta are exactly what they were
        const entry = await dashboardEntryOf(configPath)
        expect(entry.path).toBe('/dashboard')
        expect(entry.meta).toEqual({
          title: 'Harbour desk',
          description: 'Today at the support desk',
        })
        expect(await digestOf(configPath)).toBe(before)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    "CLI-DESIGN-SYSTEM-PAGES-IMPORT-013: a value a placement passes to a template is written as that placement's variable, the other placements keep theirs, and the template itself is never imported",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // A drawn value that is exactly one text input of the placement, such as the
      // card's `$label`, is the placement's variable and is carried (DEC-786): the
      // Figma half of `-028` proves it. A genuine edit inside a template is refused,
      // in `-022` (a literal the template draws) and `-023` (a structured input).

      // GIVEN: On the "Resolved today" card, the designer changes the
      // placement's own value
      const { configPath, bundleDir, cleanup } = await exportDesk()
      try {
        const templateBefore = JSON.stringify(HARBOUR_DESK.components)
        await editFigmaPage(bundleDir, DASHBOARD, (document) => {
          const base = boardOf(document, 'base')
          const resolved = layerOf(base, dashboardNode(1, 'children', 1))
          resolved.componentProperties = { ...resolved.componentProperties, value: '19' }
        })

        // WHEN: The drawing is written back
        const report = await expectPageReport(dashboardFigma(bundleDir), configPath, ['--write'])

        // THEN: The placement's own variable is a change, and is written
        const dashboard = reportPage(report, DASHBOARD)
        expect(dashboard.changes).toEqual([
          {
            node: dashboardNode(1, 'children', 1),
            property: 'vars.value',
            before: '17',
            after: '19',
          },
        ])
        const config = (await readJson(configPath)) as { components: unknown }
        const entry = await dashboardEntryOf(configPath)
        expect(nodeByKey(entry.components, 'kpi-resolved')?.['vars']).toEqual({
          label: 'Resolved today',
          value: '19',
        })
        expect(nodeByKey(entry.components, 'kpi-open')?.['vars']).toEqual({
          label: 'Open tickets',
          value: '42',
        })

        // AND: The template itself is never imported
        expect(JSON.stringify(config.components)).toBe(templateBefore)
        expect(report.templates).toEqual({ imported: false, found: 2 })
      } finally {
        await cleanup()
      }
    }
  )

  test(
    "CLI-DESIGN-SYSTEM-PAGES-IMPORT-014: an island's internals are never read, only its box",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The designer types over a cell of the ticket grid, drawn from
      // the synthetic seed
      const { configPath, bundleDir, cleanup } = await exportDesk()
      try {
        const before = await digestOf(configPath)
        await editFigmaPage(bundleDir, DASHBOARD, (document) => {
          const grid = layerOf(boardOf(document, 'base'), dashboardNode(5))
          expect(grid.locked).toBe(true)
          const walk = (layers: readonly MutableNode[]): readonly MutableNode[] =>
            layers.flatMap((layer) => [layer, ...walk(layer.children)])
          const cell = walk(grid.children).find((layer) => layer.nodeType === 'TEXT')
          expect(cell, 'the grid draws at least one cell').toBeDefined()
          if (cell !== undefined) cell.characters = 'Crane 4 offline'
        })

        // WHEN: The drawing is written back
        const report = await expectPageReport(dashboardFigma(bundleDir), configPath, ['--write'])

        // THEN: The grid is listed as not read, which is no refusal and no change
        const dashboard = reportPage(report, DASHBOARD)
        expect(dashboard.ignored.map((entry) => entry.node)).toEqual([dashboardNode(5)])
        expect(dashboard.refused).toEqual([])
        expect(dashboard.changes).toEqual([])
        expect(await digestOf(configPath)).toBe(before)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-IMPORT-015: writing into a YAML or JSON config patches only the page entries, keeps comments, and changes nothing the second time',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The support desk as a YAML config opening with the team's comment
      const { dir, cleanup } = await scratch()
      try {
        const configPath = join(dir, 'app.yaml')
        const comment = '# Harbour desk: the support team console. Owner: ops@harbour.example'
        await writeFile(
          configPath,
          `${comment}\n${JSON.stringify(HARBOUR_DESK, null, 2)}\n`,
          'utf-8'
        )
        const bundleDir = await expectPagesExport(configPath, dir)
        await editFigmaPage(bundleDir, DASHBOARD, (document) => {
          layerOf(boardOf(document, 'base'), dashboardNode(3)).characters =
            'All open tickets, oldest first.'
        })

        // WHEN: The drawing is written back
        const first = await expectPageReport(dashboardFigma(bundleDir), configPath, ['--write'])

        // THEN: The config is patched, the comment kept, every other key the same
        expect(first.written?.config).toBe(configPath)
        expect(first.written?.bytes).toBeGreaterThan(0)
        const text = await readFile(configPath, 'utf-8')
        expect(text.startsWith(comment)).toBe(true)
        const parsed = Bun.YAML.parse(text) as typeof HARBOUR_DESK
        expect(parsed.tables).toEqual(HARBOUR_DESK.tables)
        expect(parsed.components).toEqual(HARBOUR_DESK.components)
        expect(parsed.languages).toEqual(HARBOUR_DESK.languages)
        expect(nodeByKey(parsed.pages[0].components, 'intro')?.['content']).toBe(
          'All open tickets, oldest first.'
        )

        // AND: The result is a valid config
        const validated = await captureCliCommand('validate', [configPath])
        expect(validated.exitCode, `${validated.stdout}${validated.stderr}`).toBe(0)

        // WHEN: The same drawing is written a second time
        const after = await digestOf(configPath)
        const second = await expectPageReport(dashboardFigma(bundleDir), configPath, ['--write'])

        // THEN: Nothing changes
        expect(second.written?.bytes).toBe(0)
        expect(await digestOf(configPath)).toBe(after)
      } finally {
        await cleanup()
      }
    }
  )

  /**
   * DEC-817: a TypeScript config is edited in place, literal by literal (`-047`,
   * `-048`), and the whole-page sidecar is the explicit `--sidecar` mode. This
   * criterion pins that mode.
   */
  test(
    'CLI-DESIGN-SYSTEM-PAGES-IMPORT-016: with --sidecar, writing for a TypeScript config leaves it untouched and writes a page sidecar plus a printed import line',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The support desk as a TypeScript config, exported, and an edit
      const { dir, configPath, bundleDir, cleanup } = await exportDesk('ts')
      try {
        const before = await digestOf(configPath)
        await editFigmaPage(bundleDir, DASHBOARD, (document) => {
          layerOf(boardOf(document, 'base'), dashboardNode(3)).characters =
            'All open tickets, oldest first.'
        })

        // WHEN: The drawing is written back with --sidecar
        const report = await expectPageReport(dashboardFigma(bundleDir), configPath, [
          '--sidecar',
          '--write',
        ])

        // THEN: The TypeScript file is byte for byte what it was
        expect(await digestOf(configPath)).toBe(before)

        // AND: The dashboard went to a new sidecar, with the line to add
        const [sidecar] = report.written?.sidecars ?? []
        expect(sidecar?.page).toBe(DASHBOARD)
        expect(sidecar?.path.endsWith(`${DASHBOARD}.page.json`)).toBe(true)
        expect(sidecar?.importLine).toContain(`${DASHBOARD}.page.json`)

        // AND: The sidecar is the whole dashboard page entry, edit included,
        // bindings and rules kept
        const page = (await readJson(join(dir, sidecar?.path ?? ''))) as {
          name: string
          path: string
          components: readonly unknown[]
        }
        expect(page).toMatchObject({ name: DASHBOARD, path: '/dashboard' })
        expect(nodeByKey(page.components, 'intro')?.['content']).toBe(
          'All open tickets, oldest first.'
        )
        expect(nodeByKey(page.components, 'welcome')?.['content']).toBe(
          'Welcome back, $currentUser.name'
        )

        // WHEN: The import runs again with --sidecar, without --json
        const text = await importPages(dashboardFigma(bundleDir), configPath, [
          '--sidecar',
          '--write',
        ])

        // THEN: Now that the sidecar exists, it is rewritten in place and no
        // import line is printed a second time
        expect(text.exitCode).toBe(0)
        expect(text.stdout).not.toContain('import ')
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-IMPORT-017: a result that fails validation is refused before anything is written',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A drawing giving the export button a size the button does not have
      const { configPath, bundleDir, cleanup } = await exportDesk()
      try {
        const before = await digestOf(configPath)
        await editFigmaPage(bundleDir, DASHBOARD, (document) => {
          layerOf(boardOf(document, 'base'), dashboardNode(2)).componentProperties = {
            variant: 'outline',
            size: 'huge',
          }
        })

        // WHEN: It is written back
        const result = await importPages(dashboardFigma(bundleDir), configPath, ['--write'])

        // THEN: It is refused with the decoder's finding, and the config is untouched
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('huge')
        expect(result.stderr).toContain('size')
        expect(await digestOf(configPath)).toBe(before)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-IMPORT-018: a URL is refused as a source: the page import reads a local path only',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The support desk exported with its pages
      const { configPath, bundleDir, cleanup } = await exportDesk()
      try {
        // THE POSITIVE CONTROL: the local file is read
        const local = await importPages(dashboardFigma(bundleDir), configPath)
        expect(local.exitCode).toBe(0)

        // WHEN: The same document is named by a URL
        const remote = await importPages(
          'https://files.harbour.example/design/dashboard.figma.json',
          configPath
        )

        // THEN: It is refused for being a URL, not for being missing
        expect(remote.exitCode).toBe(1)
        expect(remote.stderr).toMatch(/URL/)
        expect(remote.stderr).toMatch(/local/i)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-IMPORT-019: a dry run writes nothing and prints the page diff and the page report',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An edited intro and an off-scale padding
      const { configPath, bundleDir, cleanup } = await exportDesk()
      try {
        const before = await digestOf(configPath)
        await editFigmaPage(bundleDir, DASHBOARD, (document) => {
          const base = boardOf(document, 'base')
          layerOf(base, dashboardNode(3)).characters = 'All open tickets, oldest first.'
          layerOf(base, dashboardNode(1)).paddingTop = 13
        })

        // WHEN: It is read back without --write
        const result = await importPages(dashboardFigma(bundleDir), configPath)

        // THEN: It prints the page, the change from and to, and the off-scale value
        expect(result.exitCode).toBe(0)
        expect(result.stdout).toContain(DASHBOARD)
        expect(result.stdout).toContain('Every open ticket, newest first.')
        expect(result.stdout).toContain('All open tickets, oldest first.')
        expect(result.stdout).toContain('13px')

        // AND: Nothing is written, and the report says so
        expect(await digestOf(configPath)).toBe(before)
        const report = await expectPageReport(dashboardFigma(bundleDir), configPath, ['--dry-run'])
        expect(report.written).toBeUndefined()
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-IMPORT-020: --page imports only the named page and leaves every other page untouched',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: A canvas project where both pages were edited
      const { configPath, bundleDir, cleanup } = await exportDesk()
      try {
        const dashboardBoard = await canvasBoardPath(bundleDir, DASHBOARD)
        const settingsBoard = await canvasBoardPath(bundleDir, SETTINGS)
        await writeFile(
          dashboardBoard,
          await setStampedText(
            page,
            await readFile(dashboardBoard, 'utf-8'),
            dashboardNode(3),
            'All open tickets, oldest first.'
          ),
          'utf-8'
        )
        await writeFile(
          settingsBoard,
          await setStampedText(
            page,
            await readFile(settingsBoard, 'utf-8'),
            `${SETTINGS}:/components/0`,
            'Desk settings'
          ),
          'utf-8'
        )

        // WHEN: Only the dashboard is written back
        const report = await expectPageReport(canvasDir(bundleDir), configPath, [
          '--page',
          DASHBOARD,
          '--write',
        ])

        // THEN: The report holds the dashboard alone, which changed
        expect(report.pages.map((entry) => entry.name)).toEqual([DASHBOARD])
        const config = (await readJson(configPath)) as typeof HARBOUR_DESK
        expect(nodeByKey(config.pages[0].components, 'intro')?.['content']).toBe(
          'All open tickets, oldest first.'
        )

        // AND: The settings page is exactly what it was
        expect(config.pages[1]).toEqual(HARBOUR_DESK.pages[1])
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-IMPORT-021: a page drawing given without --pages is refused naming the flag',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The dashboard's Figma page document
      const { configPath, bundleDir, cleanup } = await exportDesk()
      try {
        // THE POSITIVE CONTROL: with --pages it is read
        expect((await importPages(dashboardFigma(bundleDir), configPath)).exitCode).toBe(0)

        // WHEN: It is given to the token import, without --pages
        const result = await captureCliCommand('design-system', [
          'import',
          dashboardFigma(bundleDir),
          '--config',
          configPath,
        ])

        // THEN: It is refused naming the flag that reads it, rather than read as
        // "no tokens"
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('--pages')
      } finally {
        await cleanup()
      }
    }
  )

  test(
    "CLI-DESIGN-SYSTEM-PAGES-IMPORT-022: an edit to a component a page passes to a placement's slot is written, while an edit to the template around it is refused",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The settings page framed by the desk panel, exported; in Figma
      // the designer retitles the page's own heading in the panel's body, and
      // rewrites the panel's own "Desk settings" label
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, SLOTTED_DESK)
        const bundleDir = await expectPagesExport(configPath, dir)
        const templateBefore = JSON.stringify(SLOTTED_DESK.components)
        await editFigmaPage(bundleDir, SETTINGS, (document) => {
          const base = boardOf(document, 'base')
          layerOf(base, settingsNode(0, 'children', 0)).characters = 'Desk preferences'
          const label = layersUnder(layerOf(base, settingsNode(0))).find(
            (layer) => layer.characters === 'Desk settings'
          )
          expect(label, 'the panel draws its own label').toBeDefined()
          if (label !== undefined) label.characters = 'Panel'
        })

        // WHEN: The drawing is written back
        const report = await expectPageReport(figmaPagePath(bundleDir, SETTINGS), configPath, [
          '--write',
        ])

        // THEN: The heading edit is a change of the slotted node, and is written
        const settings = reportPage(report, SETTINGS)
        expect(settings.changes).toEqual([
          {
            node: settingsNode(0, 'children', 0),
            property: 'content',
            before: 'Settings',
            after: 'Desk preferences',
          },
        ])
        const config = (await readJson(configPath)) as typeof SLOTTED_DESK
        const placement = config.pages[1].components[0]
        expect(placement.children).toEqual([
          { type: 'text', element: 'h1', content: 'Desk preferences' },
        ])

        // AND: The edit inside the panel's own nodes is refused, by the placement
        expect(settings.refused).toEqual([
          expect.objectContaining({ node: settingsNode(0), code: 'TEMPLATE_EDIT_OUT_OF_SCOPE' }),
        ])

        // AND: The template and the other slot are exactly what they were
        expect(JSON.stringify(config.components)).toBe(templateBefore)
        expect(placement.slots).toEqual(SLOTTED_DESK.pages[1].components[0].slots)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-IMPORT-023: an edit to anything a placement draws from a structured input is refused naming the input, and the value is kept',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A settings page placing a `help-notes` template whose notes are
      // one json input, exported; in Figma the designer rewrites the first note
      const desk = NOTES_DESK
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, desk)
        const bundleDir = await expectPagesExport(configPath, dir)
        const before = await digestOf(configPath)
        await editFigmaPage(bundleDir, SETTINGS, (document) => {
          const note = layersUnder(layerOf(boardOf(document, 'base'), settingsNode(1))).find(
            (layer) => layer.characters === 'Saved changes apply to every agent.'
          )
          expect(note, 'the placement draws its first note').toBeDefined()
          if (note !== undefined) note.characters = 'Changes apply at once.'
        })

        // WHEN: The drawing is written back
        const report = await expectPageReport(figmaPagePath(bundleDir, SETTINGS), configPath, [
          '--write',
        ])

        // THEN: The edit is refused by the placement, naming the input it was drawn from
        const settings = reportPage(report, SETTINGS)
        expect(settings.refused).toEqual([
          expect.objectContaining({ node: settingsNode(1), code: 'TEMPLATE_EDIT_OUT_OF_SCOPE' }),
        ])
        expect(settings.refused[0]?.reason).toContain('notes')
        expect(settings.changes).toEqual([])

        // AND: Nothing is written: the value is kept as the config holds it
        expect(await digestOf(configPath)).toBe(before)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-IMPORT-024: an app with sign-in, a closed page and a code block comes back unedited from every design tool with zero bytes written',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The support desk as most apps are written, exported, untouched
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, SIGNED_IN_DESK)
        const bundleDir = await expectPagesExport(configPath, dir)
        const before = await digestOf(configPath)
        const sources = [
          canvasDir(bundleDir),
          join(bundleDir, 'adapters', 'penpot', `${SIGNED_IN_DESK.name}.penpot`),
          figmaPagePath(bundleDir, DASHBOARD),
          figmaPagePath(bundleDir, SETTINGS),
        ]

        for (const source of sources) {
          // WHEN: Each tool's file is read back in a dry run
          const report = await expectPageReport(source, configPath)

          // THEN: No page it holds reports a change, the code block included
          for (const page of report.pages) expectUnchanged(report, page.name)

          // WHEN: It is written
          const written = await expectPageReport(source, configPath, ['--write'])

          // THEN: Zero bytes change
          expect(written.written?.bytes, source).toBe(0)
          expect(await digestOf(configPath), source).toBe(before)
        }

        // AND: The code block and the access rule are still in the config
        const parsed = (await readJson(configPath)) as typeof SIGNED_IN_DESK
        expect(nodeByKey(parsed.pages[0].components, 'start-command')?.['content']).toBe(
          START_COMMAND
        )
        expect(parsed.pages[1].access).toEqual({ require: ['admin'], redirectTo: '/login' })
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-IMPORT-025: writing one page into a commented YAML config leaves every line outside that page byte for byte as it was, the comments between pages included',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A hand-written YAML config, commented before, between and inside
      // its pages, exported, and one text of the dashboard rewritten in Figma
      const { dir, cleanup } = await scratch()
      try {
        const configPath = join(dir, 'app.yaml')
        await writeFile(configPath, COMMENTED_DESK_YAML, 'utf-8')
        const bundleDir = await expectPagesExport(configPath, dir)
        await editFigmaPage(bundleDir, DASHBOARD, (document) => {
          layerOf(boardOf(document, 'base'), dashboardNode(1)).characters =
            'All open tickets, oldest first.'
        })

        // WHEN: The drawing is written back
        const report = await expectPageReport(figmaPagePath(bundleDir, DASHBOARD), configPath, [
          '--write',
        ])
        expect(report.written?.bytes).toBeGreaterThan(0)

        // THEN: Everything above the dashboard's entry is unchanged
        const after = await readFile(configPath, 'utf-8')
        const head = COMMENTED_DESK_YAML.slice(
          0,
          COMMENTED_DESK_YAML.indexOf('  - name: dashboard')
        )
        expect(after.startsWith(head)).toBe(true)

        // AND: Everything from the comment above the settings page to the end
        // is unchanged, the comment, the quoting and the order included
        const tail = COMMENTED_DESK_YAML.slice(COMMENTED_DESK_YAML.indexOf(SETTINGS_COMMENT))
        expect(after.endsWith(tail), after).toBe(true)

        // AND: The edit landed, and the config is still valid
        const parsed = Bun.YAML.parse(after) as typeof HARBOUR_DESK
        expect(nodeByKey(parsed.pages[0].components, 'intro')?.['content']).toBe(
          'All open tickets, oldest first.'
        )
        const validated = await captureCliCommand('validate', [configPath])
        expect(validated.exitCode, `${validated.stdout}${validated.stderr}`).toBe(0)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-IMPORT-026: inside the page it writes, a YAML write changes only the edited value, and the page keeps its comments and quoting',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The commented YAML desk, exported, one text of the dashboard
      // rewritten in Figma
      const { dir, cleanup } = await scratch()
      try {
        const configPath = join(dir, 'app.yaml')
        await writeFile(configPath, COMMENTED_DESK_YAML, 'utf-8')
        const bundleDir = await expectPagesExport(configPath, dir)
        await editFigmaPage(bundleDir, DASHBOARD, (document) => {
          layerOf(boardOf(document, 'base'), dashboardNode(1)).characters =
            'All open tickets, oldest first.'
        })

        // WHEN: The drawing is written back
        await expectPageReport(figmaPagePath(bundleDir, DASHBOARD), configPath, ['--write'])

        // THEN: The file has the same lines, and only the edited text's line differs
        const before = COMMENTED_DESK_YAML.split('\n')
        const after = (await readFile(configPath, 'utf-8')).split('\n')
        expect(after).toHaveLength(before.length)
        const changed = before.flatMap((line, index) => (line === after[index] ? [] : [index]))
        const introLine = before.indexOf('        content: Every open ticket, newest first.')
        expect(changed).toEqual([introLine])

        // AND: That line now holds the new text, however it is quoted
        expect(after[introLine]?.startsWith('        content: ')).toBe(true)
        expect(Bun.YAML.parse(after[introLine]?.trim() ?? '')).toEqual({
          content: 'All open tickets, oldest first.',
        })
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-IMPORT-033: a canvas exported with a seed folder, state boards, mounted components and both prototypes comes back unedited with no change on any page and zero bytes written, its Prototype board and undrawn branches read as nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: The harbour console exported with everything the export can
      // add to a canvas: seeded rows and accounts, a query state board, a dark
      // board, a board per seeded vessel, and the stateful Prototype board
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, HARBOUR_CONSOLE)
        await writeSeedFolder(dir, HARBOUR_SEED)
        const bundleDir = join(dir, 'design-system')
        const exported = await captureCliCommand('design-system', [
          configPath,
          '--format',
          'bundle',
          '--pages',
          '--seed',
          join(dir, 'seed'),
          '--now',
          HARBOUR_NOW,
          '--state',
          'vessel:tab=history',
          '--state',
          'fleet:theme=dark',
          '--prototype=app',
          '--output',
          bundleDir,
        ])
        expect(exported.exitCode, `${exported.stdout}${exported.stderr}`).toBe(0)
        const before = await digestOf(configPath)

        // WHEN: The canvas is read back unedited
        const report = await expectPageReport(canvasDir(bundleDir), configPath)

        // THEN: Every page reports no change: a branch the default board did
        // not draw is no removal, a seeded value is no edit, a mounted
        // component is the node it stands for
        for (const page of report.pages) expectUnchanged(report, page.name)
        expect(report.pages.map((page) => page.name)).toEqual(
          expect.arrayContaining(['fleet', 'vessel'])
        )
        // AND: The Prototype board is no page of the app
        expect(
          report.pages.map((page) => page.name).filter((name) => /prototype/i.test(name))
        ).toEqual([])

        // WHEN: It is written
        const written = await expectPageReport(canvasDir(bundleDir), configPath, ['--write'])

        // THEN: Zero bytes change
        expect(written.written?.bytes).toBe(0)
        expect(await digestOf(configPath)).toBe(before)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-IMPORT-034: a text edited on a state board of a page, dark or phone, is read and written as an edit of that page, never as a new page',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      test.setTimeout(240_000)
      // GIVEN: The harbour console's not-found page exported with a dark board
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, HARBOUR_CONSOLE)
        const bundleDir = join(dir, 'design-system')
        const exported = await captureCliCommand('design-system', [
          configPath,
          '--format',
          'bundle',
          '--pages',
          '--state',
          'not-found:theme=dark',
          '--output',
          bundleDir,
        ])
        expect(exported.exitCode, `${exported.stdout}${exported.stderr}`).toBe(0)

        // AND: The designer rewrites its heading on the dark board only
        const dark = await stateBoardOf(bundleDir, 'not-found', 'theme=dark')
        const headingId = /<h1\b[^>]*data-sovrium-id="([^"]+)"/.exec(dark.html)?.[1]
        expect(headingId, 'the dark board stamps no heading').toBeDefined()
        await writeFile(
          join(canvasDir(bundleDir), dark.file),
          await setStampedText(page, dark.html, headingId as string, 'No berth by that name'),
          'utf-8'
        )

        // WHEN: The canvas is written back
        const report = await expectPageReport(canvasDir(bundleDir), configPath, ['--write'])

        // THEN: The change is the not-found page's, and no other page appears
        expect(reportPage(report, 'not-found').changes).toEqual([
          {
            node: headingId,
            property: 'content',
            before: 'No such berth in this harbour',
            after: 'No berth by that name',
          },
        ])
        const declared = new Set<string>(HARBOUR_CONSOLE.pages.map((entry) => entry.name))
        expect(
          report.pages.map((entry) => entry.name).filter((name) => !declared.has(name))
        ).toEqual([])

        // AND: The config's not-found page now reads the designer's heading
        const config = (await readJson(configPath)) as typeof HARBOUR_CONSOLE
        expect(JSON.stringify(config.pages.find((entry) => entry.name === 'not-found'))).toContain(
          'No berth by that name'
        )
      } finally {
        await cleanup()
      }
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test covering the scenarios above, one step per criterion
  // ============================================================================

  /**
   * CLI-DESIGN-SYSTEM-PAGES-IMPORT-027 (DEC-786, ADR-022 A13 bound 4).
   *
   * An app such as the console writes almost all its copy as `$t:` keys, so a
   * designer's retitle in Claude Design is an edit to translated copy on nearly
   * every board. The import writes the edited text into the DEFAULT language's
   * entry for that key and reports every other language holding the key as
   * needing translation, without touching it. The page keeps its key.
   */
  test(
    'CLI-DESIGN-SYSTEM-PAGES-IMPORT-027: an edit to translated copy rewrites the default language entry of its key, keeps the key in the page, and reports each other language as needing translation without writing it',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: The support desk in English and French, exported; in the Claude
      // Design canvas the designer retitles the dashboard, whose title is the
      // translated `dashboard.title`
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, BILINGUAL_DESK)
        const bundleDir = await expectPagesExport(configPath, dir)
        const board = await canvasBoardPath(bundleDir, DASHBOARD)
        await writeFile(
          board,
          await setStampedText(
            page,
            await readFile(board, 'utf-8'),
            dashboardNode(0),
            'At a glance'
          ),
          'utf-8'
        )

        // WHEN: The canvas is written back
        const report = await expectPageReport(canvasDir(bundleDir), configPath, ['--write'])

        // THEN: The translation change is reported as written, naming the
        // language it wrote and the languages left to translate
        expect(reportPage(report, DASHBOARD).translations).toEqual([
          expect.objectContaining({
            node: dashboardNode(0),
            key: '$t:dashboard.title',
            before: 'Support overview',
            after: 'At a glance',
            written: 'en',
            needsTranslation: ['fr'],
          }),
        ])

        // AND: The default language's entry holds the new text
        const config = (await readJson(configPath)) as typeof BILINGUAL_DESK
        expect(config.languages.translations.en['dashboard.title']).toBe('At a glance')

        // AND: The French entry is exactly what it was — a translation is
        // written by a person who reads French, never guessed
        expect(config.languages.translations.fr['dashboard.title']).toBe('Vue d’ensemble')

        // AND: The page still names the key, not the text
        expect(config.pages[0].components[0]).toMatchObject({ content: '$t:dashboard.title' })
      } finally {
        await cleanup()
      }
    }
  )

  /**
   * CLI-DESIGN-SYSTEM-PAGES-IMPORT-028 (DEC-786, ADR-022 A13 bound 6): a
   * placement's own `$variable` values are the placement's to change.
   *
   * Every console page, for one, places the `console-shell` template, whose body
   * class is the placement's `bodyClass` input, so taking `max-w-5xl` off a
   * board is an edit to that input. A drawn value that is EXACTLY one text input
   * of the placement — a class list that is `$bodyClass`, a heading that is
   * `$heading` — is the placement's variable, not the template's definition, and
   * is written as `vars.<input>`. For a TypeScript config written with
   * `--sidecar`, the page goes to its sidecar. That is the explicit mode
   * (DEC-817): the default rewrites the literal in place.
   */
  test(
    'CLI-DESIGN-SYSTEM-PAGES-IMPORT-028: an edit to a value a placement passes as one text input is written as that variable of the placement, into the page sidecar for a TypeScript config written with --sidecar, and the template is left as it was',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: The desk as a TypeScript config whose settings page places a
      // `desk-shell` template, passing its body class and its heading as text
      // inputs; in the canvas the designer drops the width cap from the body
      // class and rewrites the heading
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, SHELL_DESK, 'ts')
        const before = await digestOf(configPath)
        const bundleDir = await expectPagesExport(configPath, dir)
        const board = await canvasBoardPath(bundleDir, SETTINGS)
        const html = await readFile(board, 'utf-8')
        const widened = await page.evaluate(
          ({ source, target }) => {
            const doc = new DOMParser().parseFromString(source, 'text/html')
            const shell = doc.querySelector(`[data-sovrium-id="${target}"]`)
            if (shell === null) throw new Error(`no element is stamped ${target}`)
            shell.setAttribute(
              'class',
              (shell.getAttribute('class') ?? '').replace(/\s*max-w-5xl\b/, '')
            )
            const heading = shell.querySelector('h1')
            if (heading === null) throw new Error('the shell draws no heading')
            heading.textContent = 'Desk preferences'
            return `<!doctype html>\n${doc.documentElement.outerHTML}`
          },
          { source: html, target: settingsNode(0) }
        )
        await writeFile(board, widened, 'utf-8')

        // WHEN: The canvas is written back
        const report = await expectPageReport(canvasDir(bundleDir), configPath, [
          '--sidecar',
          '--write',
        ])

        // THEN: Both edits are changes of the placement's variables, none refused
        const settings = reportPage(report, SETTINGS)
        expect(settings.refused).toEqual([])
        expect(settings.changes).toEqual(
          expect.arrayContaining([
            {
              node: settingsNode(0),
              property: 'vars.bodyClass',
              before: 'flex flex-col gap-6 p-4 max-w-5xl',
              after: 'flex flex-col gap-6 p-4',
            },
            {
              node: settingsNode(0),
              property: 'vars.heading',
              before: 'Settings',
              after: 'Desk preferences',
            },
          ])
        )

        // AND: The TypeScript file is untouched and the page went to its sidecar
        expect(await digestOf(configPath)).toBe(before)
        const sidecar = (report.written?.sidecars ?? []).find((entry) => entry.page === SETTINGS)
        expect(sidecar?.path.endsWith(`${SETTINGS}.page.json`)).toBe(true)
        const written = (await readJson(join(dir, sidecar?.path ?? ''))) as {
          readonly components: readonly Readonly<Record<string, unknown>>[]
        }
        expect(nodeByKey(written.components, 'settings-shell')?.['vars']).toEqual({
          bodyClass: 'flex flex-col gap-6 p-4',
          heading: 'Desk preferences',
        })

        // AND: The template is never imported
        expect(report.templates).toEqual(expect.objectContaining({ imported: false }))
      } finally {
        await cleanup()
      }

      // GIVEN: The JSON desk drawn in Figma; inside the "Open tickets" card the
      // designer rewrites the label, which the stat card draws from the placement's
      // `$label` and nothing else
      const desk = await exportDesk()
      try {
        const templateBefore = JSON.stringify(HARBOUR_DESK.components)
        await editFigmaPage(desk.bundleDir, DASHBOARD, (document) => {
          const open = layerOf(boardOf(document, 'base'), dashboardNode(1, 'children', 0))
          const label = open.children.find((layer) => layer.characters === 'Open tickets')
          expect(label, 'the card draws its label').toBeDefined()
          if (label !== undefined) label.characters = 'Open requests'
        })

        // WHEN: The drawing is written back
        const report = await expectPageReport(dashboardFigma(desk.bundleDir), desk.configPath, [
          '--write',
        ])

        // THEN: The label edit is the placement's `vars.label`, and nothing is refused
        const dashboard = reportPage(report, DASHBOARD)
        expect(dashboard.refused).toEqual([])
        expect(dashboard.changes).toEqual([
          {
            node: dashboardNode(1, 'children', 0),
            property: 'vars.label',
            before: 'Open tickets',
            after: 'Open requests',
          },
        ])
        const entry = await dashboardEntryOf(desk.configPath)
        expect(nodeByKey(entry.components, 'kpi-open')?.['vars']).toEqual({
          label: 'Open requests',
          value: '42',
        })

        // AND: The stat card template is exactly what it was
        const config = (await readJson(desk.configPath)) as { components: unknown }
        expect(JSON.stringify(config.components)).toBe(templateBefore)
      } finally {
        await desk.cleanup()
      }
    }
  )

  /**
   * A designer's edit the import does not carry (a bound text, a template's own
   * markup, an island's rows) is reported by name.
   */
  test(
    'CLI-DESIGN-SYSTEM-PAGES-IMPORT-029: on a Claude Design canvas, every edit the import does not carry is reported by name with its reason, never read as no change',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: The support desk, exported; on the canvas's dashboard board the
      // designer rewrites the bound greeting, restyles the "Open tickets" card
      // the stat card template draws, and retitles a row of the ticket grid
      const { configPath, bundleDir, cleanup } = await exportDesk()
      try {
        const before = await digestOf(configPath)
        const board = await canvasBoardPath(bundleDir, DASHBOARD)
        const edited = await page.evaluate(
          ({ source, greeting, card, grid }) => {
            const doc = new DOMParser().parseFromString(source, 'text/html')
            const stamped = (id: string): Element => {
              const element = doc.querySelector(`[data-sovrium-id="${id}"]`)
              if (element === null) throw new Error(`no element is stamped ${id}`)
              return element
            }
            stamped(greeting).textContent = 'Good morning, team'
            const open = stamped(card)
            open.setAttribute('class', `${open.getAttribute('class') ?? ''} border-2`)
            const cell = stamped(grid).querySelector('td')
            if (cell === null) throw new Error('the grid draws no row')
            cell.textContent = 'Crane 4 offline'
            return `<!doctype html>\n${doc.documentElement.outerHTML}`
          },
          {
            source: await readFile(board, 'utf-8'),
            greeting: dashboardNode(4),
            card: dashboardNode(1, 'children', 0),
            grid: dashboardNode(5),
          }
        )
        await writeFile(board, edited, 'utf-8')

        // WHEN: The canvas is written back
        const report = await expectPageReport(canvasDir(bundleDir), configPath, ['--write'])

        // THEN: The greeting is refused as an edit of the text a binding fills,
        // and the card as an edit inside its template
        const dashboard = reportPage(report, DASHBOARD)
        expect(dashboard.refused).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ node: dashboardNode(4), code: 'BINDING_EDIT' }),
            expect.objectContaining({
              node: dashboardNode(1, 'children', 0),
              code: 'TEMPLATE_EDIT_OUT_OF_SCOPE',
            }),
          ])
        )

        // AND: The grid's row is listed as an island's internals, not read
        expect(dashboard.ignored.map((entry) => entry.node)).toEqual([dashboardNode(5)])

        // AND: Nothing is written, and the text report names every one of them
        expect(dashboard.changes).toEqual([])
        expect(await digestOf(configPath)).toBe(before)
        const printed = await importPages(canvasDir(bundleDir), configPath)
        expect(printed.stdout).toContain(`refused BINDING_EDIT at ${dashboardNode(4)}`)
        expect(printed.stdout).toContain(`not read: ${dashboardNode(5)}`)
        const dashboardLines = printed.stdout.slice(0, printed.stdout.indexOf(`\n${SETTINGS}\n`))
        expect(dashboardLines).not.toContain('No change: the config already draws this page.')
      } finally {
        await cleanup()
      }
    }
  )

  /**
   * One board naming a page the config does not declare never stops the import,
   * and a board without its stamp never takes its page from the first link of
   * its navigation.
   */
  test(
    "CLI-DESIGN-SYSTEM-PAGES-IMPORT-030: a board drawing a page the config does not declare is skipped and named while the others are imported, and a board's page is read from its root, never from a link it draws",
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: The support desk, exported; in the canvas the designer adds an
      // "audit-log" board the config does not declare, and the settings board
      // has lost its export stamp and draws a link to the dashboard first
      const { configPath, bundleDir, cleanup } = await exportDesk()
      try {
        const dashboardBoard = await readFile(await canvasBoardPath(bundleDir, DASHBOARD), 'utf-8')
        const auditBoard = dashboardBoard
          .replaceAll('data-sovrium-page="dashboard"', 'data-sovrium-page="audit-log"')
          .replaceAll(
            '&quot;page&quot;:&quot;dashboard&quot;',
            '&quot;page&quot;:&quot;audit-log&quot;'
          )
        await mkdir(join(canvasDir(bundleDir), 'audit-log'), { recursive: true })
        await writeFile(join(canvasDir(bundleDir), 'audit-log', 'AuditLog.dc.html'), auditBoard)
        const indexPath = join(canvasDir(bundleDir), 'canvas.json')
        const index = (await readJson(indexPath)) as { boards: Record<string, unknown> }
        await writeFile(
          indexPath,
          JSON.stringify({
            ...index,
            boards: { ...index.boards, 'audit-log/AuditLog.dc.html': { page: 'audit-log' } },
          })
        )
        const settingsPath = await canvasBoardPath(bundleDir, SETTINGS)
        const settings = await page.evaluate(
          (source) => {
            const doc = new DOMParser().parseFromString(source, 'text/html')
            const root = doc.querySelector('[data-sovrium-page]')
            if (root === null) throw new Error('the board carries no stamp')
            root.removeAttribute('data-sovrium-export')
            const link = doc.createElement('a')
            link.setAttribute('href', '#')
            link.setAttribute('data-sovrium-href', '/dashboard')
            link.setAttribute('data-sovrium-page', 'dashboard')
            root.querySelector('main')?.prepend(link)
            return `<!doctype html>\n${doc.documentElement.outerHTML}`
          },
          await readFile(settingsPath, 'utf-8')
        )
        await writeFile(settingsPath, settings, 'utf-8')

        // WHEN: The canvas is read
        const report = await expectPageReport(canvasDir(bundleDir), configPath)

        // THEN: Both declared pages are read, each from its own board
        expect(report.pages.map((entry) => entry.name)).toEqual([DASHBOARD, SETTINGS])
        expectUnchanged(report, DASHBOARD)

        // AND: The audit-log board is skipped, by name, with its reason
        expect(report.skipped).toEqual([
          {
            drawing: 'audit-log/AuditLog.dc.html',
            reason: expect.stringContaining('audit-log, which this config does not declare'),
          },
        ])
      } finally {
        await cleanup()
      }
    }
  )

  /**
   * A badge's `variant` holds no tone, and a collapsible requires a trigger
   * label: each is read from the drawing, so `--write` never produces an invalid
   * page.
   */
  test(
    'CLI-DESIGN-SYSTEM-PAGES-IMPORT-031: a new badge is written with its tone as its badge variant and a new collapsible with its drawn trigger as its label, and a collapsible drawn with no label is refused rather than written invalid',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: The support desk, exported; on the dashboard board the designer
      // adds a destructive badge, a collapsible with its trigger and a text
      // inside it, and a second collapsible whose trigger reads nothing
      const { configPath, bundleDir, cleanup } = await exportDesk()
      try {
        const board = await canvasBoardPath(bundleDir, DASHBOARD)
        const edited = await page.evaluate(
          ({ source, after }) => {
            const doc = new DOMParser().parseFromString(source, 'text/html')
            const intro = doc.querySelector(`[data-sovrium-id="${after}"]`)
            if (intro === null) throw new Error(`no element is stamped ${after}`)
            intro.insertAdjacentHTML(
              'afterend',
              [
                '<span data-kit="badge" data-kit-variant="destructive">Overdue</span>',
                '<details data-kit="collapsible"><summary>Show escalation rules</summary>',
                '<p data-kit="text">Tickets older than two days are escalated.</p></details>',
                '<details data-kit="collapsible"><summary></summary>',
                '<p data-kit="text">Nothing labels this one.</p></details>',
              ].join('')
            )
            return `<!doctype html>\n${doc.documentElement.outerHTML}`
          },
          { source: await readFile(board, 'utf-8'), after: dashboardNode(3) }
        )
        await writeFile(board, edited, 'utf-8')

        // WHEN: The canvas is written back
        const report = await expectPageReport(canvasDir(bundleDir), configPath, ['--write'])

        // THEN: The badge is written with its tone, the collapsible with its label
        const components = (await dashboardEntryOf(configPath)).components as readonly Readonly<
          Record<string, unknown>
        >[]
        expect(components[4]).toEqual({
          type: 'badge',
          badgeVariant: 'destructive',
          children: ['Overdue'],
        })
        expect(components[5]).toEqual({
          type: 'collapsible',
          triggerLabel: 'Show escalation rules',
          children: [
            { type: 'text', element: 'p', content: 'Tickets older than two days are escalated.' },
          ],
        })

        // AND: The unlabelled collapsible is refused for the label it needs, and
        // the text inside it is kept rather than lost with it
        expect(reportPage(report, DASHBOARD).refused).toEqual([
          expect.objectContaining({ code: 'REQUIRED_VALUE_MISSING' }),
        ])
        expect(components[6]).toEqual({
          type: 'text',
          element: 'p',
          content: 'Nothing labels this one.',
        })

        // AND: The config still validates
        const validated = await captureCliCommand('validate', [configPath])
        expect(validated.exitCode, `${validated.stdout}${validated.stderr}`).toBe(0)
      } finally {
        await cleanup()
      }
    }
  )

  /**
   * An app that declares no `design.spacing`, the console among them, is read
   * against the default scale, never against an empty one.
   */
  test(
    'CLI-DESIGN-SYSTEM-PAGES-IMPORT-032: for an app declaring no spacing, a drawn length is read against the default spacing scale every app renders with, and one off it names the nearest default step',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: The support desk with no `design` of its own, exported; on the
      // canvas the designer sets the KPI row's gap to 12px and its padding to 13px
      const { dir, cleanup } = await scratch()
      try {
        const { design: _design, ...undesigned } = HARBOUR_DESK
        const configPath = await writeConfig(dir, undesigned)
        const bundleDir = await expectPagesExport(configPath, dir)
        const board = await canvasBoardPath(bundleDir, DASHBOARD)
        const edited = await page.evaluate(
          ({ source, row }) => {
            const doc = new DOMParser().parseFromString(source, 'text/html')
            const element = doc.querySelector(`[data-sovrium-id="${row}"]`)
            if (element === null) throw new Error(`no element is stamped ${row}`)
            element.setAttribute('style', 'gap: 12px; padding: 13px')
            return `<!doctype html>\n${doc.documentElement.outerHTML}`
          },
          { source: await readFile(board, 'utf-8'), row: dashboardNode(1) }
        )
        await writeFile(board, edited, 'utf-8')

        // WHEN: The canvas is written back
        const report = await expectPageReport(canvasDir(bundleDir), configPath, ['--write'])

        // THEN: The gap on the default scale is written as its utility
        const row = nodeByKey((await dashboardEntryOf(configPath)).components, 'kpi-row') as {
          readonly props: { readonly className: string }
        }
        expect(row.props.className.split(' ')).toContain('gap-3')

        // AND: The padding off it is reported with the nearest default step, never written
        expect(reportPage(report, DASHBOARD).offScale).toEqual([
          expect.objectContaining({
            property: 'layout.padding',
            value: '13px',
            nearestToken: 'spacing.3',
          }),
        ])
        expect(row.props.className.split(' ')).toContain('p-6')
      } finally {
        await cleanup()
      }
    }
  )

  // ============================================================================
  // The canvas round trip (DEC-817): every difference carried or named, a
  // class read for layout, colour and type as tokens, new pages, and a
  // TypeScript literal rewritten in place. Edits here are made on the Claude
  // Design canvas, the drawing an agent edits as source.
  // ============================================================================

  test(
    'CLI-DESIGN-SYSTEM-PAGES-IMPORT-035: on a Claude Design canvas, a text wrapped in a styled span is reported naming the span and its colour, per node with --json and in the text report, never as no change',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: The support desk, exported; on the dashboard board an agent
      // wraps the intro's text in a span coloured #6737b7, the text unchanged
      const { configPath, bundleDir, cleanup } = await exportDesk()
      try {
        const before = await digestOf(configPath)
        const board = await canvasBoardPath(bundleDir, DASHBOARD)
        await writeFile(
          board,
          await editStampedBoard(page, await readFile(board, 'utf-8'), [
            {
              id: dashboardNode(3),
              innerHtml: '<span style="color:#6737b7">Every open ticket, newest first.</span>',
            },
          ]),
          'utf-8'
        )

        // WHEN: The canvas is read with --json
        const report = await expectPageReport(canvasDir(bundleDir), configPath)

        // THEN: The span is refused on the intro as a layer that is no kit
        // component, naming it
        const dashboard = reportPage(report, DASHBOARD)
        expect(dashboard.refused).toContainEqual(
          expect.objectContaining({
            node: dashboardNode(3),
            code: 'NOT_A_KIT_COMPONENT',
            reason: expect.stringContaining('span'),
          })
        )

        // AND: Its colour, on no token, is named with the nearest token
        expect(dashboard.offScale).toContainEqual(
          expect.objectContaining({
            node: dashboardNode(3),
            property: 'style.color',
            value: '#6737b7',
            nearestToken: expect.stringMatching(/^color\./),
          })
        )

        // AND: The text itself is the same, so it is no content change
        expect(dashboard.changes).toEqual([])

        // WHEN: The canvas is written back, reading the text report
        const printed = await importPages(canvasDir(bundleDir), configPath, ['--write'])

        // THEN: The dashboard's lines name the span and its colour, and never
        // say the config already draws the page
        expect(printed.exitCode).toBe(0)
        const lines = dashboardLinesOf(printed.stdout)
        expect(lines).toContain(`refused NOT_A_KIT_COMPONENT at ${dashboardNode(3)}`)
        expect(lines).toContain('#6737b7')
        expect(lines).not.toContain('No change: the config already draws this page.')

        // AND: Nothing was written
        expect(await digestOf(configPath)).toBe(before)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-IMPORT-036: on a Claude Design canvas, no change is printed only when the drawing equals the unedited export, whitespace and serialisation aside, and a class the import does not read is named on its node',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: The support desk, exported; the dashboard board is re-serialised
      // by a browser and re-indented, with no edit
      const { configPath, bundleDir, cleanup } = await exportDesk()
      try {
        const board = await canvasBoardPath(bundleDir, DASHBOARD)
        const exported = await readFile(board, 'utf-8')
        const reserialised = (await editStampedBoard(page, exported, [])).replaceAll('><', '>\n  <')
        await writeFile(board, reserialised, 'utf-8')

        // WHEN: The canvas is read
        const unedited = await importPages(canvasDir(bundleDir), configPath)

        // THEN: The dashboard is reported unchanged: other bytes, the same drawing
        expect(unedited.exitCode).toBe(0)
        expect(dashboardLinesOf(unedited.stdout)).toContain(
          'No change: the config already draws this page.'
        )

        // WHEN: The agent adds `italic underline` to the intro's classes
        await writeFile(
          board,
          await editStampedBoard(page, exported, [
            { id: dashboardNode(3), attributes: { class: 'italic underline' } },
          ]),
          'utf-8'
        )
        const report = await expectPageReport(canvasDir(bundleDir), configPath)

        // THEN: Each class is named on the intro with --json
        const named = JSON.stringify(namedEntriesOf(report, DASHBOARD, dashboardNode(3)))
        expect(named).toContain('italic')
        expect(named).toContain('underline')

        // AND: The text report names them, never as no change
        const printed = dashboardLinesOf(
          (await importPages(canvasDir(bundleDir), configPath)).stdout
        )
        expect(printed).toContain(dashboardNode(3))
        expect(printed).toContain('italic')
        expect(printed).not.toContain('No change: the config already draws this page.')
      } finally {
        await cleanup()
      }
    }
  )

  test(
    "CLI-DESIGN-SYSTEM-PAGES-IMPORT-037: on a Claude Design canvas, a container's gap and padding edited in its class list on the token scale are reported and written as their utilities",
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: The support desk, exported; an agent edits the KPI row's class
      // list from `gap-4 p-6` to `gap-6 p-8`, leaving the md classes and the
      // export's data-kit-layout as they were
      const { configPath, bundleDir, cleanup } = await exportDesk()
      try {
        const board = await canvasBoardPath(bundleDir, DASHBOARD)
        await writeFile(
          board,
          await editStampedBoard(page, await readFile(board, 'utf-8'), [
            {
              id: dashboardNode(1),
              attributes: { class: 'flex flex-row gap-6 p-8 md:flex md:flex-row md:gap-8 md:p-6' },
            },
          ]),
          'utf-8'
        )

        // WHEN: The canvas is written back
        const report = await expectPageReport(canvasDir(bundleDir), configPath, ['--write'])

        // THEN: Both are reported in the tree's units
        expect(reportPage(report, DASHBOARD).changes).toEqual([
          { node: dashboardNode(1), property: 'layout.gap', before: '1rem', after: '1.5rem' },
          { node: dashboardNode(1), property: 'layout.padding', before: '1.5rem', after: '2rem' },
        ])

        // AND: The base classes are written, the md ones left as they were
        const row = nodeByKey((await dashboardEntryOf(configPath)).components, 'kpi-row') as {
          props: { className: string }
          responsive: { md: { props: { className: string } } }
        }
        expect(row.props.className.split(' ')).toEqual(['flex', 'flex-row', 'gap-6', 'p-8'])
        expect(row.responsive.md.props.className.split(' ')).toEqual([
          'flex',
          'flex-row',
          'gap-8',
          'p-6',
        ])
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-IMPORT-038: on a Claude Design canvas, a breakpoint-prefixed class edit is written to that breakpoint of the page',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: The support desk, exported; an agent widens the KPI row's md
      // gap in its class list, `md:gap-8` to `md:gap-12`
      const { configPath, bundleDir, cleanup } = await exportDesk()
      try {
        const board = await canvasBoardPath(bundleDir, DASHBOARD)
        await writeFile(
          board,
          await editStampedBoard(page, await readFile(board, 'utf-8'), [
            {
              id: dashboardNode(1),
              attributes: { class: 'flex flex-row gap-4 p-6 md:flex md:flex-row md:gap-12 md:p-6' },
            },
          ]),
          'utf-8'
        )

        // WHEN: The canvas is written back
        const report = await expectPageReport(canvasDir(bundleDir), configPath, ['--write'])

        // THEN: The change is the md breakpoint's
        expect(reportPage(report, DASHBOARD).changes).toEqual([
          { node: dashboardNode(1), property: 'responsive.md.gap', before: '2rem', after: '3rem' },
        ])

        // AND: It is written where the page keeps its md layout, the base untouched
        const row = nodeByKey((await dashboardEntryOf(configPath)).components, 'kpi-row') as {
          props: { className: string }
          responsive: { md: { props: { className: string } } }
        }
        expect(row.responsive.md.props.className.split(' ')).toEqual([
          'flex',
          'flex-row',
          'gap-12',
          'p-6',
        ])
        expect(row.props.className.split(' ')).toEqual(['flex', 'flex-row', 'gap-4', 'p-6'])
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-IMPORT-039: on a Claude Design canvas, an arbitrary class value off the token scale is reported with the nearest token and never written',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: The support desk, exported; an agent sets the KPI row's gap to
      // `gap-[13px]` in its class list
      const { configPath, bundleDir, cleanup } = await exportDesk()
      try {
        const before = await digestOf(configPath)
        const board = await canvasBoardPath(bundleDir, DASHBOARD)
        await writeFile(
          board,
          await editStampedBoard(page, await readFile(board, 'utf-8'), [
            {
              id: dashboardNode(1),
              attributes: {
                class: 'flex flex-row gap-[13px] p-6 md:flex md:flex-row md:gap-8 md:p-6',
              },
            },
          ]),
          'utf-8'
        )

        // WHEN: The canvas is written back
        const report = await expectPageReport(canvasDir(bundleDir), configPath, ['--write'])

        // THEN: It is reported off the scale with the step to snap to, and is no change
        expect(reportPage(report, DASHBOARD).offScale).toEqual([
          {
            node: dashboardNode(1),
            property: 'layout.gap',
            value: '13px',
            nearestToken: 'spacing.3',
          },
        ])
        expect(reportPage(report, DASHBOARD).changes).toEqual([])

        // AND: The config is byte for byte what it was
        expect(report.written?.bytes).toBe(0)
        expect(await digestOf(configPath)).toBe(before)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-IMPORT-040: when a node sets a layout value in its style, its class list and its kit layout with different values, the style wins over the class and the class over the kit layout, and the report names each overridden source',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: The support desk, exported; on the KPI row the agent writes
      // `gap-6 p-8` in the class list and the properties panel sets an inline
      // `gap: 2rem`, while the export's data-kit-layout still reads `gap-4 p-6`
      const { configPath, bundleDir, cleanup } = await exportDesk()
      try {
        const board = await canvasBoardPath(bundleDir, DASHBOARD)
        await writeFile(
          board,
          await editStampedBoard(page, await readFile(board, 'utf-8'), [
            {
              id: dashboardNode(1),
              attributes: {
                class: 'flex flex-row gap-6 p-8 md:flex md:flex-row md:gap-8 md:p-6',
                style: 'gap: 2rem',
              },
            },
          ]),
          'utf-8'
        )

        // WHEN: The canvas is written back
        const report = await expectPageReport(canvasDir(bundleDir), configPath, ['--write'])

        // THEN: The gap is the style's and the padding the class's
        expect(reportPage(report, DASHBOARD).changes).toEqual([
          { node: dashboardNode(1), property: 'layout.gap', before: '1rem', after: '2rem' },
          { node: dashboardNode(1), property: 'layout.padding', before: '1.5rem', after: '2rem' },
        ])
        const row = nodeByKey((await dashboardEntryOf(configPath)).components, 'kpi-row') as {
          props: { className: string }
        }
        expect(row.props.className.split(' ')).toEqual(['flex', 'flex-row', 'gap-8', 'p-8'])

        // AND: Each conflict names the source kept and the ones overridden
        expect(reportPage(report, DASHBOARD).conflicts).toEqual([
          {
            node: dashboardNode(1),
            property: 'layout.gap',
            kept: 'style',
            overridden: ['class', 'data-kit-layout'],
            value: '2rem',
          },
          {
            node: dashboardNode(1),
            property: 'layout.padding',
            kept: 'class',
            overridden: ['data-kit-layout'],
            value: '2rem',
          },
        ])

        // AND: The text report names them too
        const printed = await importPages(canvasDir(bundleDir), configPath)
        expect(dashboardLinesOf(printed.stdout)).toMatch(/layout\.gap.*style.*class/)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    "CLI-DESIGN-SYSTEM-PAGES-IMPORT-041: on a Claude Design canvas, a colour or a type size equal to one of the app's tokens, by value or by its variable, is written as that token's class",
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: The support desk with `muted` at #f1f3f5, `primary` and a
      // `lead` type step at 1.25rem, exported; on the dashboard board the
      // designer sets the KPI row's background to #f1f3f5, and the intro's
      // colour to var(--primary) and its size to 1.25rem
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, TOKEN_DESK)
        const bundleDir = await expectPagesExport(configPath, dir)
        const board = await canvasBoardPath(bundleDir, DASHBOARD)
        await writeFile(
          board,
          await editStampedBoard(page, await readFile(board, 'utf-8'), [
            { id: dashboardNode(1), attributes: { style: 'background: #f1f3f5' } },
            {
              id: dashboardNode(3),
              attributes: { style: 'color: var(--primary); font-size: 1.25rem' },
            },
          ]),
          'utf-8'
        )

        // WHEN: The canvas is written back
        const report = await expectPageReport(canvasDir(bundleDir), configPath, ['--write'])

        // THEN: Each is reported as the class of its token, none off the scale
        const dashboard = reportPage(report, DASHBOARD)
        expect(dashboard.changes).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              node: dashboardNode(1),
              property: 'style.background',
              after: 'bg-muted',
            }),
            expect.objectContaining({
              node: dashboardNode(3),
              property: 'style.color',
              after: 'text-primary',
            }),
            expect.objectContaining({
              node: dashboardNode(3),
              property: 'style.typography',
              after: 'text-lead',
            }),
          ])
        )
        expect(dashboard.offScale).toEqual([])

        // AND: The classes are written on the two nodes, and the config validates
        const entry = await dashboardEntryOf(configPath)
        const row = nodeByKey(entry.components, 'kpi-row') as { props: { className: string } }
        const intro = nodeByKey(entry.components, 'intro') as { props: { className: string } }
        expect(row.props.className.split(' ')).toContain('bg-muted')
        expect(intro.props.className.split(' ')).toEqual(
          expect.arrayContaining(['text-primary', 'text-lead'])
        )
        const validated = await captureCliCommand('validate', [configPath])
        expect(validated.exitCode, validated.stdout + validated.stderr).toBe(0)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-IMPORT-042: on a Claude Design canvas, a colour matching no token is reported with the nearest colour token and never written',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: The support desk with its colour tokens, exported; the designer
      // sets the intro's colour to #123456, a value no token holds
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, TOKEN_DESK)
        const bundleDir = await expectPagesExport(configPath, dir)
        const before = await digestOf(configPath)
        const board = await canvasBoardPath(bundleDir, DASHBOARD)
        await writeFile(
          board,
          await editStampedBoard(page, await readFile(board, 'utf-8'), [
            { id: dashboardNode(3), attributes: { style: 'color: #123456' } },
          ]),
          'utf-8'
        )

        // WHEN: The canvas is written back
        const report = await expectPageReport(canvasDir(bundleDir), configPath, ['--write'])

        // THEN: It is reported with the nearest colour token, and is no change
        expect(reportPage(report, DASHBOARD).offScale).toEqual([
          {
            node: dashboardNode(3),
            property: 'style.color',
            value: '#123456',
            nearestToken: expect.stringMatching(/^color\.[a-z-]+$/),
          },
        ])
        expect(reportPage(report, DASHBOARD).changes).toEqual([])

        // AND: Nothing was approximated into the config
        expect(await digestOf(configPath)).toBe(before)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    "CLI-DESIGN-SYSTEM-PAGES-IMPORT-043: with --tokens, a colour changed in the canvas's token file is written to the design of a JSON or YAML config alongside the page edits, and reported, never written, for a TypeScript config",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The support desk with its colour tokens, exported; in the canvas
      // the Theme menu darkens `primary` in the light theme, and the intro is
      // rewritten on the dashboard board
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, TOKEN_DESK)
        const bundleDir = await expectPagesExport(configPath, dir)
        const tokensPath = join(canvasDir(bundleDir), 'ds', 'harbour-desk', 'tokens.json')
        const darken = async (path: string): Promise<void> => {
          const tokens = (await readJson(path)) as {
            color: { tokens: { name: string; value: Record<string, string> }[] }
          }
          for (const token of tokens.color.tokens) {
            if (token.name === 'primary') token.value = { ...token.value, light: '#1c3faa' }
          }
          await writeFile(path, JSON.stringify(tokens, null, 2), 'utf-8')
        }
        await darken(tokensPath)
        const board = await canvasBoardPath(bundleDir, DASHBOARD)
        await writeFile(
          board,
          (await readFile(board, 'utf-8')).replace(
            'Every open ticket, newest first.',
            'All open tickets, oldest first.'
          ),
          'utf-8'
        )

        // WHEN: The canvas is written back with --tokens
        const report = await expectPageReport(canvasDir(bundleDir), configPath, [
          '--tokens',
          '--write',
        ])

        // THEN: The token change is reported and written
        expect(report.tokens).toEqual({
          changes: [{ token: 'primary', theme: 'light', before: '#3b5bdb', after: '#1c3faa' }],
          written: true,
        })
        const config = (await readJson(configPath)) as typeof TOKEN_DESK
        expect(config.design.colors.primary).toBe('#1c3faa')

        // AND: The page edit came back in the same run
        const entry = await dashboardEntryOf(configPath)
        expect(nodeByKey(entry.components, 'intro')?.['content']).toBe(
          'All open tickets, oldest first.'
        )

        // GIVEN: The same desk as a TypeScript config, its primary darkened in the canvas
        await mkdir(join(dir, 'ts'), { recursive: true })
        const tsConfig = await writeConfig(join(dir, 'ts'), TOKEN_DESK, 'ts')
        const tsBundle = await expectPagesExport(tsConfig, join(dir, 'ts'))
        await darken(join(canvasDir(tsBundle), 'ds', 'harbour-desk', 'tokens.json'))
        const tsBefore = await digestOf(tsConfig)

        // WHEN: It is written back with --tokens
        const tsReport = await expectPageReport(canvasDir(tsBundle), tsConfig, [
          '--tokens',
          '--write',
        ])

        // THEN: The change is reported, not written, and says why
        expect(tsReport.tokens?.changes).toEqual([
          { token: 'primary', theme: 'light', before: '#3b5bdb', after: '#1c3faa' },
        ])
        expect(tsReport.tokens?.written).toBe(false)
        expect(tsReport.tokens?.reason).toContain('TypeScript')
        expect(await digestOf(tsConfig)).toBe(tsBefore)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-IMPORT-044: with --new-pages, a board drawing a page the config does not declare is imported as a new page named after the page its root names, at /<name>, its kit nodes added, and the config validates; without the flag it is skipped and named',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: The support desk, exported; in the canvas the designer adds a
      // `usage` board holding a heading and a sentence, both kit text
      const { configPath, bundleDir, cleanup } = await exportDesk()
      try {
        await addCanvasBoard(page, bundleDir, {
          file: 'usage/Usage.dc.html',
          page: 'usage',
          mainHtml:
            '<h1 data-kit="text">Usage</h1><p data-kit="text">Seats used this month: 14 of 20.</p>',
        })

        // WHEN: The canvas is read without --new-pages
        const skipped = await expectPageReport(canvasDir(bundleDir), configPath)

        // THEN: The board is skipped and named
        expect(skipped.skipped).toEqual([
          {
            drawing: 'usage/Usage.dc.html',
            reason: expect.stringContaining('usage, which this config does not declare'),
          },
        ])

        // WHEN: It is written back with --new-pages
        const report = await expectPageReport(canvasDir(bundleDir), configPath, [
          '--new-pages',
          '--write',
        ])

        // THEN: The report holds a new page at /usage with its two nodes added
        const usage = reportPage(report, 'usage')
        expect(usage.created).toEqual({ path: '/usage' })
        expect(usage.added.map((addition) => addition.type)).toEqual(['text', 'text'])
        expect(report.skipped ?? []).toEqual([])

        // AND: The config gains the page, with the app's default access, and validates
        const config = (await readJson(configPath)) as {
          pages: { name: string; path: string; access?: unknown; components: unknown[] }[]
        }
        const created = config.pages.find((entry) => entry.name === 'usage')
        expect(created?.path).toBe('/usage')
        expect(created?.access).toBeUndefined()
        expect(created?.components).toEqual([
          expect.objectContaining({ type: 'text', element: 'h1', content: 'Usage' }),
          expect.objectContaining({
            type: 'text',
            element: 'p',
            content: 'Seats used this month: 14 of 20.',
          }),
        ])
        const validated = await captureCliCommand('validate', [configPath])
        expect(validated.exitCode, validated.stdout + validated.stderr).toBe(0)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    "CLI-DESIGN-SYSTEM-PAGES-IMPORT-045: with --new-pages, a new board's data-sovrium-path is its page's path and its data-sovrium-like names the declared page whose access it copies",
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: The signed-in desk, whose settings page is closed to admins,
      // exported; the designer adds a usage board marked for /settings/usage,
      // like the settings page
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, SIGNED_IN_DESK)
        const bundleDir = await expectPagesExport(configPath, dir)
        await addCanvasBoard(page, bundleDir, {
          file: 'usage/Usage.dc.html',
          page: 'usage',
          rootAttributes: {
            'data-sovrium-path': '/settings/usage',
            'data-sovrium-like': SETTINGS,
          },
          mainHtml: '<h1 data-kit="text">Seat usage</h1>',
        })

        // WHEN: It is written back with --new-pages
        const report = await expectPageReport(canvasDir(bundleDir), configPath, [
          '--new-pages',
          '--write',
        ])

        // THEN: The new page takes that path and names the page it is like
        expect(reportPage(report, 'usage').created).toEqual({
          path: '/settings/usage',
          like: SETTINGS,
        })

        // AND: It is written with the settings page's access
        const config = (await readJson(configPath)) as {
          pages: { name: string; path: string; access?: unknown }[]
        }
        const created = config.pages.find((entry) => entry.name === 'usage')
        expect(created?.path).toBe('/settings/usage')
        expect(created?.access).toEqual({ require: ['admin'], redirectTo: '/login' })
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-IMPORT-046: with --new-pages, a new board whose path a declared page already takes is refused naming the board, the path and that page, and nothing is written',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: The support desk, exported; the designer adds an overview board
      // marked for /dashboard, the dashboard's own path
      const { configPath, bundleDir, cleanup } = await exportDesk()
      try {
        const before = await digestOf(configPath)
        await addCanvasBoard(page, bundleDir, {
          file: 'overview/Overview.dc.html',
          page: 'overview',
          rootAttributes: { 'data-sovrium-path': '/dashboard' },
          mainHtml: '<h1 data-kit="text">Overview</h1>',
        })

        // WHEN: It is written back with --new-pages
        const result = await importPages(canvasDir(bundleDir), configPath, [
          '--new-pages',
          '--write',
        ])

        // THEN: It is refused by name: the board, the path and the page holding it
        expect(result.exitCode).toBe(1)
        const output = result.stdout + result.stderr
        expect(output).toContain('overview/Overview.dc.html')
        expect(output).toContain('/dashboard')
        expect(output).toContain(DASHBOARD)

        // AND: Nothing is written, not even the other boards
        expect(await digestOf(configPath)).toBe(before)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-IMPORT-047: writing for a TypeScript config rewrites the edited literal in place in the module that owns the page and nothing else, so the page keeps following its helpers, and a second write changes nothing',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: A TypeScript desk whose footer comes from a helper module,
      // exported; the designer rewrites the intro, a literal of app.ts
      const { dir, cleanup } = await scratch()
      try {
        const { configPath, shellPath, bundleDir } = await exportLiteralDesk(dir)
        const board = await canvasBoardPath(bundleDir, DASHBOARD)
        await writeFile(
          board,
          await setStampedText(
            page,
            await readFile(board, 'utf-8'),
            dashboardNode(1),
            'All open tickets, oldest first.'
          ),
          'utf-8'
        )

        // WHEN: The canvas is written back
        const report = await expectPageReport(canvasDir(bundleDir), configPath, ['--write'])

        // THEN: The one literal is reported rewritten, at its line of app.ts
        const line = lineOf(LITERAL_DESK_TS, 'Every open ticket, newest first.')
        expect(report.written?.literals).toEqual([
          {
            file: 'app.ts',
            line,
            before: 'Every open ticket, newest first.',
            after: 'All open tickets, oldest first.',
          },
        ])
        expect(report.written?.sidecars ?? []).toEqual([])

        // AND: app.ts differs from what it was on that one line only, and the
        // helper module is untouched
        const after = (await readFile(configPath, 'utf-8')).split('\n')
        const original = LITERAL_DESK_TS.split('\n')
        expect(after).toHaveLength(original.length)
        const differing = original.flatMap((text, index) =>
          after[index] === text ? [] : [index + 1]
        )
        expect(differing).toEqual([line])
        expect(after[line - 1]).toContain("'All open tickets, oldest first.'")
        expect(await readFile(shellPath, 'utf-8')).toBe(DESK_SHELL_TS)
        expect((await listFiles(dir)).filter((path) => path.endsWith('.page.json'))).toEqual([])

        // AND: The config validates, and a second write changes nothing
        const validated = await captureCliCommand('validate', [configPath])
        expect(validated.exitCode, validated.stdout + validated.stderr).toBe(0)
        const again = await expectPageReport(canvasDir(bundleDir), configPath, ['--write'])
        expect(again.written?.bytes).toBe(0)

        // AND: The page still follows its helper: a new footer in shell.ts
        // reaches the next export of the page
        await writeFile(
          shellPath,
          DESK_SHELL_TS.replace('runs around the clock', 'answers within the hour'),
          'utf-8'
        )
        const next = await expectPagesExport(configPath, dir, 'next')
        expect((await defaultBoardOf(next, DASHBOARD)).html).toContain(
          'Harbour desk support answers within the hour.'
        )
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-IMPORT-048: writing for a TypeScript config refuses an edit to a value that is not a literal of the module owning the page, naming the file and line where it is computed, and writes nothing in its place',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: The TypeScript desk, exported; the designer rewrites the
      // computed open count and the footer a helper module returns
      const { dir, cleanup } = await scratch()
      try {
        const { configPath, shellPath, bundleDir } = await exportLiteralDesk(dir)
        const board = await canvasBoardPath(bundleDir, DASHBOARD)
        const counted = await setStampedText(
          page,
          await readFile(board, 'utf-8'),
          dashboardNode(2),
          '40 tickets are open'
        )
        await writeFile(
          board,
          await setStampedText(page, counted, dashboardNode(3), 'Support answers by morning.'),
          'utf-8'
        )

        // WHEN: The canvas is written back
        const report = await expectPageReport(canvasDir(bundleDir), configPath, ['--write'])

        // THEN: Each edit is refused as no literal, naming where it is computed
        const countLine = lineOf(LITERAL_DESK_TS, 'OPEN_COUNT} tickets are open')
        const footerLine = lineOf(DESK_SHELL_TS, 'Harbour desk support runs around the clock.')
        expect(reportPage(report, DASHBOARD).refused).toEqual([
          {
            node: dashboardNode(2),
            code: 'NOT_A_LITERAL',
            reason: expect.stringContaining(`app.ts:${countLine}`),
          },
          {
            node: dashboardNode(3),
            code: 'NOT_A_LITERAL',
            reason: expect.stringContaining(`shell.ts:${footerLine}`),
          },
        ])

        // AND: Nothing is written, and no sidecar is written in its place
        expect(await readFile(configPath, 'utf-8')).toBe(LITERAL_DESK_TS)
        expect(await readFile(shellPath, 'utf-8')).toBe(DESK_SHELL_TS)
        expect(report.written?.bytes).toBe(0)
        expect(report.written?.sidecars ?? []).toEqual([])
        expect((await listFiles(dir)).filter((path) => path.endsWith('.page.json'))).toEqual([])
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-IMPORT-049: an edited literal keeps the space it starts or ends with exactly as drawn, in the reported change and in the written config',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: A sentence drawn as three literal spans, the spaces between
      // them carried by the literals themselves, exported; on the canvas the
      // designer rewrites the first span to "guided " and the last to
      // " last year", keeping the space each starts or ends with
      const { dir, cleanup } = await scratch()
      try {
        const configPath = await writeConfig(dir, SPACED_SENTENCE)
        const bundleDir = await expectPagesExport(configPath, dir)
        const board = await canvasBoardPath(bundleDir, SENTENCE_PAGE)
        const first = await setStampedText(
          page,
          await readFile(board, 'utf-8'),
          sentenceNode(0),
          'guided '
        )
        await writeFile(
          board,
          await setStampedText(page, first, sentenceNode(2), ' last year'),
          'utf-8'
        )

        // WHEN: The canvas is read as a dry run
        const report = await expectPageReport(canvasDir(bundleDir), configPath, ['--dry-run'])

        // THEN: Each change keeps its space on both sides of the arrow
        expect(reportPage(report, SENTENCE_PAGE).changes).toEqual([
          {
            node: sentenceNode(0),
            property: 'content',
            before: 'accompanied ',
            after: 'guided ',
          },
          {
            node: sentenceNode(2),
            property: 'content',
            before: ' this year',
            after: ' last year',
          },
        ])

        // WHEN: The canvas is written back
        await expectPageReport(canvasDir(bundleDir), configPath, ['--write'])

        // THEN: The config holds the literals as drawn, so the page still
        // reads "guided 70 clients last year" and never "guided70 clients"
        const written = (await readJson(configPath)) as typeof SPACED_SENTENCE
        expect(written.pages[0]?.components[0]?.children.map((span) => span.content)).toEqual([
          'guided ',
          '70 clients',
          ' last year',
        ])
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-DESIGN-SYSTEM-PAGES-IMPORT-REGRESSION: a developer brings a reworked page back into the config and reviews the change',
    { tag: ['@regression', '@domain:cli'] },
    async ({ page }) => {
      test.setTimeout(600_000)
      const { dir, configPath, bundleDir, cleanup } = await exportDesk()
      try {
        await test.step('CLI-DESIGN-SYSTEM-PAGES-IMPORT-001: the unedited drawing writes zero bytes', async () => {
          const before = await digestOf(configPath)
          const report = await expectPageReport(dashboardFigma(bundleDir), configPath, ['--write'])
          expect(report.written?.bytes).toBe(0)
          expect(await digestOf(configPath)).toBe(before)
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-IMPORT-019: a dry run prints the change and writes nothing', async () => {
          await editFigmaPage(bundleDir, DASHBOARD, (document) => {
            const base = boardOf(document, 'base')
            layerOf(base, dashboardNode(3)).characters = 'All open tickets, oldest first.'
            layerOf(base, dashboardNode(2)).componentProperties = {
              variant: 'destructive',
              size: 'lg',
            }
            layerOf(base, dashboardNode(4)).characters = 'Welcome back, Ada'
            layerOf(base, dashboardNode(0)).characters = 'At a glance'
            Object.assign(layerOf(base, dashboardNode(1)), {
              itemSpacing: 24,
              boundVariables: { itemSpacing: 'spacing/6' },
              paddingTop: 13,
            })
          })
          const before = await digestOf(configPath)
          const result = await importPages(dashboardFigma(bundleDir), configPath)
          expect(result.exitCode).toBe(0)
          expect(result.stdout).toContain('All open tickets, oldest first.')
          expect(await digestOf(configPath)).toBe(before)
        })

        const report = await expectPageReport(dashboardFigma(bundleDir), configPath, ['--write'])
        const dashboard = reportPage(report, DASHBOARD)
        const entry = await dashboardEntryOf(configPath)

        await test.step('CLI-DESIGN-SYSTEM-PAGES-IMPORT-005: the variant and size are written', async () => {
          expect(nodeByKey(entry.components, 'export-csv')).toMatchObject({
            variant: 'destructive',
            size: 'lg',
          })
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-IMPORT-006: the gap on the scale is written as its utility', async () => {
          const row = nodeByKey(entry.components, 'kpi-row') as { props: { className: string } }
          expect(row.props.className.split(' ')).toContain('gap-6')
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-IMPORT-007: the off-scale padding is reported, not written', async () => {
          expect(dashboard.offScale.map((entry) => entry.value)).toEqual(['13px'])
          const row = nodeByKey(entry.components, 'kpi-row') as { props: { className: string } }
          expect(row.props.className.split(' ')).toContain('p-6')
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-IMPORT-008: the literal intro is written', async () => {
          expect(nodeByKey(entry.components, 'intro')?.['content']).toBe(
            'All open tickets, oldest first.'
          )
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-IMPORT-010: the bound greeting is refused and kept', async () => {
          expect(dashboard.refused.map((refusal) => refusal.code)).toContain('BINDING_EDIT')
          expect(nodeByKey(entry.components, 'welcome')?.['content']).toBe(
            'Welcome back, $currentUser.name'
          )
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-IMPORT-011: the translated title is reported against its key, which the page keeps', async () => {
          expect(dashboard.translations.map((change) => change.key)).toEqual(['$t:dashboard.title'])
          expect(nodeByKey(entry.components, 'page-title')?.['content']).toBe('$t:dashboard.title')
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-IMPORT-015: a second write changes nothing, and the config validates', async () => {
          const second = await expectPageReport(dashboardFigma(bundleDir), configPath, ['--write'])
          expect(second.written?.bytes).toBe(0)
          const validated = await captureCliCommand('validate', [configPath])
          expect(validated.exitCode).toBe(0)
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-IMPORT-018: a URL is refused', async () => {
          const remote = await importPages(
            'https://files.harbour.example/dashboard.figma.json',
            configPath
          )
          expect(remote.exitCode).toBe(1)
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-IMPORT-021: a page drawing without --pages is refused', async () => {
          const result = await captureCliCommand('design-system', [
            'import',
            dashboardFigma(bundleDir),
            '--config',
            configPath,
          ])
          expect(result.exitCode).toBe(1)
          expect(result.stderr).toContain('--pages')
        })

        /** One fresh export per structural step, so each step reads its own drawing. */
        const freshDesk = async (
          check: (desk: Awaited<ReturnType<typeof exportDesk>>) => Promise<void>
        ): Promise<void> => {
          const desk = await exportDesk()
          try {
            await check(desk)
          } finally {
            await desk.cleanup()
          }
        }

        await test.step('CLI-DESIGN-SYSTEM-PAGES-IMPORT-002: a different type at a path is a removal and an addition', async () => {
          await freshDesk(async (desk) => {
            await editFigmaPage(desk.bundleDir, SETTINGS, (document) => {
              const layer = layerOf(boardOf(document, 'base'), `${SETTINGS}:/components/1`)
              layer.sovrium = { id: `${SETTINGS}:/components/1`, type: 'badge' }
              layer.componentProperties = {}
            })
            const swapped = reportPage(
              await expectPageReport(figmaPagePath(desk.bundleDir, SETTINGS), desk.configPath),
              SETTINGS
            )
            expect(swapped.removed).toEqual([`${SETTINGS}:/components/1`])
            expect(swapped.added).toEqual([{ node: `${SETTINGS}:/components/1`, type: 'badge' }])
          })
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-IMPORT-003: a reorder is written as a move', async () => {
          await freshDesk(async (desk) => {
            await editFigmaPage(desk.bundleDir, DASHBOARD, (document) => {
              layerOf(boardOf(document, 'base'), dashboardNode(1)).children.reverse()
            })
            const moved = await expectPageReport(dashboardFigma(desk.bundleDir), desk.configPath, [
              '--write',
            ])
            expect(reportPage(moved, DASHBOARD).moved).toContainEqual({
              node: dashboardNode(1, 'children', 1),
              to: dashboardNode(1, 'children', 0),
            })
            const row = nodeByKey((await dashboardEntryOf(desk.configPath)).components, 'kpi-row')
            expect(keysOf([row])).toEqual(['kpi-row', 'kpi-resolved', 'kpi-open'])
          })
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-IMPORT-004: a deleted node is removed', async () => {
          await freshDesk(async (desk) => {
            await editFigmaPage(desk.bundleDir, DASHBOARD, (document) => {
              const { list, index } = parentListOf(boardOf(document, 'base'), dashboardNode(3))
              list.splice(index, 1)
            })
            const removed = await expectPageReport(
              dashboardFigma(desk.bundleDir),
              desk.configPath,
              ['--write']
            )
            expect(reportPage(removed, DASHBOARD).removed).toEqual([dashboardNode(3)])
            const page = await dashboardEntryOf(desk.configPath)
            expect(nodeByKey(page.components, 'intro')).toBeUndefined()
          })
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-IMPORT-009: a new kit node is added and a stray layer refused', async () => {
          await freshDesk(async (desk) => {
            await editFigmaPage(desk.bundleDir, DASHBOARD, (document) => {
              const { list, index } = parentListOf(boardOf(document, 'base'), dashboardNode(3))
              list.splice(
                index + 1,
                0,
                {
                  name: 'Button',
                  nodeType: 'INSTANCE',
                  sovrium: { type: 'button' },
                  componentProperties: { variant: 'secondary', size: 'sm' },
                  children: [
                    { name: 'label', nodeType: 'TEXT', characters: 'Assign to me', children: [] },
                  ],
                },
                { name: 'Hero illustration', nodeType: 'RECTANGLE', width: 320, children: [] }
              )
            })
            const added = reportPage(
              await expectPageReport(dashboardFigma(desk.bundleDir), desk.configPath, ['--write']),
              DASHBOARD
            )
            expect(added.added).toEqual([{ node: dashboardNode(4), type: 'button' }])
            expect(added.refused.map((refusal) => refusal.code)).toEqual(['NOT_A_KIT_COMPONENT'])
          })
        })

        await test.step("CLI-DESIGN-SYSTEM-PAGES-IMPORT-013: a placement's variable is written, the template is not imported", async () => {
          await freshDesk(async (desk) => {
            await editFigmaPage(desk.bundleDir, DASHBOARD, (document) => {
              const base = boardOf(document, 'base')
              const resolved = layerOf(base, dashboardNode(1, 'children', 1))
              resolved.componentProperties = { ...resolved.componentProperties, value: '19' }
            })
            const templated = await expectPageReport(
              dashboardFigma(desk.bundleDir),
              desk.configPath,
              ['--write']
            )
            const page = await dashboardEntryOf(desk.configPath)
            expect(nodeByKey(page.components, 'kpi-resolved')?.['vars']).toEqual({
              label: 'Resolved today',
              value: '19',
            })
            expect(templated.templates).toEqual({ imported: false, found: 2 })
          })
        })

        await test.step("CLI-DESIGN-SYSTEM-PAGES-IMPORT-022: an edit to a placement's slotted component is written", async () => {
          const slotted = await scratch()
          try {
            const slottedPath = await writeConfig(slotted.dir, SLOTTED_DESK)
            const slottedBundle = await expectPagesExport(slottedPath, slotted.dir)
            await editFigmaPage(slottedBundle, SETTINGS, (document) => {
              const base = boardOf(document, 'base')
              layerOf(base, settingsNode(0, 'children', 0)).characters = 'Desk preferences'
            })
            const written = await expectPageReport(
              figmaPagePath(slottedBundle, SETTINGS),
              slottedPath,
              ['--write']
            )
            expect(reportPage(written, SETTINGS).refused).toEqual([])
            const config = (await readJson(slottedPath)) as typeof SLOTTED_DESK
            expect(config.pages[1].components[0].children).toEqual([
              { type: 'text', element: 'h1', content: 'Desk preferences' },
            ])
          } finally {
            await slotted.cleanup()
          }
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-IMPORT-023: an edit to what a structured input draws is refused naming it', async () => {
          const notes = await scratch()
          try {
            const notesPath = await writeConfig(notes.dir, NOTES_DESK)
            const notesBundle = await expectPagesExport(notesPath, notes.dir)
            const before = await digestOf(notesPath)
            await editFigmaPage(notesBundle, SETTINGS, (document) => {
              const note = layersUnder(layerOf(boardOf(document, 'base'), settingsNode(1))).find(
                (layer) => layer.characters === 'Saved changes apply to every agent.'
              )
              if (note !== undefined) note.characters = 'Changes apply at once.'
            })
            const refused = await expectPageReport(
              figmaPagePath(notesBundle, SETTINGS),
              notesPath,
              ['--write']
            )
            expect(reportPage(refused, SETTINGS).refused[0]?.reason).toContain('notes')
            expect(await digestOf(notesPath)).toBe(before)
          } finally {
            await notes.cleanup()
          }
        })

        await test.step("CLI-DESIGN-SYSTEM-PAGES-IMPORT-014: an island's internals are listed as not read", async () => {
          await freshDesk(async (desk) => {
            await editFigmaPage(desk.bundleDir, DASHBOARD, (document) => {
              const grid = layerOf(boardOf(document, 'base'), dashboardNode(5))
              const walk = (layers: readonly MutableNode[]): readonly MutableNode[] =>
                layers.flatMap((layer) => [layer, ...walk(layer.children)])
              const cell = walk(grid.children).find((layer) => layer.nodeType === 'TEXT')
              if (cell !== undefined) cell.characters = 'Crane 4 offline'
            })
            const island = await expectPageReport(dashboardFigma(desk.bundleDir), desk.configPath)
            expect(reportPage(island, DASHBOARD).ignored.map((entry) => entry.node)).toEqual([
              dashboardNode(5),
            ])
          })
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-IMPORT-017: a result that fails validation is refused', async () => {
          await freshDesk(async (desk) => {
            const before = await digestOf(desk.configPath)
            await editFigmaPage(desk.bundleDir, DASHBOARD, (document) => {
              layerOf(boardOf(document, 'base'), dashboardNode(2)).componentProperties = {
                variant: 'outline',
                size: 'huge',
              }
            })
            const invalid = await importPages(dashboardFigma(desk.bundleDir), desk.configPath, [
              '--write',
            ])
            expect(invalid.exitCode).toBe(1)
            expect(invalid.stderr).toContain('huge')
            expect(await digestOf(desk.configPath)).toBe(before)
          })
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-IMPORT-020: --page imports only the named page of a canvas', async () => {
          await freshDesk(async (desk) => {
            const dashboardBoard = await canvasBoardPath(desk.bundleDir, DASHBOARD)
            const settingsBoard = await canvasBoardPath(desk.bundleDir, SETTINGS)
            for (const [board, id, text] of [
              [dashboardBoard, dashboardNode(3), 'All open tickets, oldest first.'],
              [settingsBoard, `${SETTINGS}:/components/0`, 'Desk settings'],
            ] as const) {
              await writeFile(
                board,
                await setStampedText(page, await readFile(board, 'utf-8'), id, text),
                'utf-8'
              )
            }
            const only = await expectPageReport(canvasDir(desk.bundleDir), desk.configPath, [
              '--page',
              DASHBOARD,
              '--write',
            ])
            expect(only.pages.map((entry) => entry.name)).toEqual([DASHBOARD])
            const config = (await readJson(desk.configPath)) as typeof HARBOUR_DESK
            expect(config.pages[1]).toEqual(HARBOUR_DESK.pages[1])
          })
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-IMPORT-016: with --sidecar, a TypeScript config gets a sidecar and stays untouched', async () => {
          await mkdir(join(dir, 'ts'), { recursive: true })
          const tsConfig = await writeConfig(join(dir, 'ts'), HARBOUR_DESK, 'ts')
          const tsBundle = await expectPagesExport(tsConfig, join(dir, 'ts'))
          await editFigmaPage(tsBundle, DASHBOARD, (document) => {
            layerOf(boardOf(document, 'base'), dashboardNode(3)).characters = 'Open tickets first.'
          })
          const before = await digestOf(tsConfig)
          const tsReport = await expectPageReport(figmaPagePath(tsBundle, DASHBOARD), tsConfig, [
            '--sidecar',
            '--write',
          ])
          expect(await digestOf(tsConfig)).toBe(before)
          expect(tsReport.written?.sidecars?.[0]?.page).toBe(DASHBOARD)
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-IMPORT-024: a signed-in app comes back unedited from every tool', async () => {
          await mkdir(join(dir, 'signed'), { recursive: true })
          const signedPath = await writeConfig(join(dir, 'signed'), SIGNED_IN_DESK)
          const signedBundle = await expectPagesExport(signedPath, join(dir, 'signed'))
          const before = await digestOf(signedPath)
          for (const source of [
            canvasDir(signedBundle),
            join(signedBundle, 'adapters', 'penpot', `${SIGNED_IN_DESK.name}.penpot`),
            figmaPagePath(signedBundle, DASHBOARD),
            figmaPagePath(signedBundle, SETTINGS),
          ]) {
            const written = await expectPageReport(source, signedPath, ['--write'])
            expect(written.written?.bytes, source).toBe(0)
          }
          expect(await digestOf(signedPath)).toBe(before)
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-IMPORT-025: a YAML write leaves every line outside the page as it was', async () => {
          await mkdir(join(dir, 'yaml'), { recursive: true })
          const yamlPath = join(dir, 'yaml', 'app.yaml')
          await writeFile(yamlPath, COMMENTED_DESK_YAML, 'utf-8')
          const yamlBundle = await expectPagesExport(yamlPath, join(dir, 'yaml'))
          await editFigmaPage(yamlBundle, DASHBOARD, (document) => {
            layerOf(boardOf(document, 'base'), dashboardNode(1)).characters =
              'All open tickets, oldest first.'
          })
          await expectPageReport(figmaPagePath(yamlBundle, DASHBOARD), yamlPath, ['--write'])
          const after = await readFile(yamlPath, 'utf-8')
          expect(
            after.endsWith(COMMENTED_DESK_YAML.slice(COMMENTED_DESK_YAML.indexOf(SETTINGS_COMMENT)))
          ).toBe(true)
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-IMPORT-026: inside the page only the edited line changes', async () => {
          const before = COMMENTED_DESK_YAML.split('\n')
          const after = (await readFile(join(dir, 'yaml', 'app.yaml'), 'utf-8')).split('\n')
          const introLine = before.indexOf('        content: Every open ticket, newest first.')
          expect(before.flatMap((line, index) => (line === after[index] ? [] : [index]))).toEqual([
            introLine,
          ])
        })

        /** One fresh scratch export of a config, for the canvas steps below. */
        const freshCanvas = async (
          config: unknown,
          check: (desk: {
            readonly configPath: string
            readonly bundleDir: string
            readonly dir: string
          }) => Promise<void>,
          extension: 'json' | 'ts' = 'json'
        ): Promise<void> => {
          const fresh = await scratch()
          try {
            const configPath = await writeConfig(fresh.dir, config, extension)
            const bundleDir = await expectPagesExport(configPath, fresh.dir)
            await check({ configPath, bundleDir, dir: fresh.dir })
          } finally {
            await fresh.cleanup()
          }
        }

        /** A board rewritten through the DOM, the way a designer's tool would. */
        const editBoard = async (
          path: string,
          edit: { readonly id: string; readonly html?: string; readonly className?: string }
        ): Promise<void> => {
          const html = await page.evaluate(
            ({ source, id, insert, className }) => {
              const doc = new DOMParser().parseFromString(source, 'text/html')
              const element = doc.querySelector(`[data-sovrium-id="${id}"]`)
              if (element === null) throw new Error(`no element is stamped ${id}`)
              if (insert !== undefined) element.insertAdjacentHTML('afterend', insert)
              if (className !== undefined) element.setAttribute('class', className)
              return `<!doctype html>\n${doc.documentElement.outerHTML}`
            },
            {
              source: await readFile(path, 'utf-8'),
              id: edit.id,
              insert: edit.html,
              className: edit.className,
            }
          )
          await writeFile(path, html, 'utf-8')
        }

        await test.step('CLI-DESIGN-SYSTEM-PAGES-IMPORT-027: a translated edit writes the default language and names the others', async () => {
          await freshCanvas(BILINGUAL_DESK, async (desk) => {
            const board = await canvasBoardPath(desk.bundleDir, DASHBOARD)
            await writeFile(
              board,
              await setStampedText(
                page,
                await readFile(board, 'utf-8'),
                dashboardNode(0),
                'At a glance'
              )
            )
            const report = await expectPageReport(canvasDir(desk.bundleDir), desk.configPath, [
              '--write',
            ])
            expect(reportPage(report, DASHBOARD).translations).toEqual([
              expect.objectContaining({ written: 'en', needsTranslation: ['fr'] }),
            ])
            const config = (await readJson(desk.configPath)) as typeof BILINGUAL_DESK
            expect(config.languages.translations.en['dashboard.title']).toBe('At a glance')
            expect(config.languages.translations.fr['dashboard.title']).toBe('Vue d’ensemble')
            expect(config.pages[0].components[0]).toMatchObject({ content: '$t:dashboard.title' })
          })
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-IMPORT-028: a value that is one text input is written as the placement variable', async () => {
          await freshCanvas(
            SHELL_DESK,
            async (desk) => {
              await editBoard(await canvasBoardPath(desk.bundleDir, SETTINGS), {
                id: settingsNode(0),
                className: 'flex flex-col gap-6 p-4',
              })
              const report = await expectPageReport(canvasDir(desk.bundleDir), desk.configPath, [
                '--sidecar',
                '--write',
              ])
              const settings = reportPage(report, SETTINGS)
              expect(settings.refused).toEqual([])
              expect(settings.changes).toEqual([
                expect.objectContaining({
                  property: 'vars.bodyClass',
                  after: 'flex flex-col gap-6 p-4',
                }),
              ])
              expect(report.written?.sidecars?.[0]?.page).toBe(SETTINGS)
            },
            'ts'
          )
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-IMPORT-029: every edit a canvas carries and the import does not is reported', async () => {
          await freshCanvas(HARBOUR_DESK, async (desk) => {
            const board = await canvasBoardPath(desk.bundleDir, DASHBOARD)
            await writeFile(
              board,
              await setStampedText(
                page,
                await readFile(board, 'utf-8'),
                dashboardNode(4),
                'Good morning, team'
              )
            )
            await editBoard(board, { id: dashboardNode(1, 'children', 0), className: 'border-2' })
            const dashboard = reportPage(
              await expectPageReport(canvasDir(desk.bundleDir), desk.configPath),
              DASHBOARD
            )
            expect(dashboard.refused.map((refusal) => refusal.code).toSorted()).toEqual([
              'BINDING_EDIT',
              'TEMPLATE_EDIT_OUT_OF_SCOPE',
            ])
          })
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-IMPORT-030: a board of an undeclared page is skipped, the rest imported', async () => {
          await freshCanvas(HARBOUR_DESK, async (desk) => {
            const source = await readFile(await canvasBoardPath(desk.bundleDir, DASHBOARD), 'utf-8')
            await mkdir(join(canvasDir(desk.bundleDir), 'audit-log'), { recursive: true })
            await writeFile(
              join(canvasDir(desk.bundleDir), 'audit-log', 'AuditLog.dc.html'),
              source
                .replaceAll('data-sovrium-page="dashboard"', 'data-sovrium-page="audit-log"')
                .replaceAll(
                  '&quot;page&quot;:&quot;dashboard&quot;',
                  '&quot;page&quot;:&quot;audit-log&quot;'
                )
            )
            const indexPath = join(canvasDir(desk.bundleDir), 'canvas.json')
            const index = (await readJson(indexPath)) as { boards: Record<string, unknown> }
            await writeFile(
              indexPath,
              JSON.stringify({
                ...index,
                boards: { ...index.boards, 'audit-log/AuditLog.dc.html': { page: 'audit-log' } },
              })
            )
            const report = await expectPageReport(canvasDir(desk.bundleDir), desk.configPath)
            expect(report.pages.map((entry) => entry.name)).toEqual([DASHBOARD, SETTINGS])
            expect(report.skipped?.map((entry) => entry.drawing)).toEqual([
              'audit-log/AuditLog.dc.html',
            ])
          })
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-IMPORT-031: a new badge keeps its tone and a new collapsible its label', async () => {
          await freshCanvas(HARBOUR_DESK, async (desk) => {
            await editBoard(await canvasBoardPath(desk.bundleDir, DASHBOARD), {
              id: dashboardNode(3),
              html:
                '<span data-kit="badge" data-kit-variant="destructive">Overdue</span>' +
                '<details data-kit="collapsible"><summary>Show escalation rules</summary></details>',
            })
            await expectPageReport(canvasDir(desk.bundleDir), desk.configPath, ['--write'])
            const components = (await dashboardEntryOf(desk.configPath))
              .components as readonly Readonly<Record<string, unknown>>[]
            expect(components[4]).toMatchObject({ type: 'badge', badgeVariant: 'destructive' })
            expect(components[5]).toMatchObject({
              type: 'collapsible',
              triggerLabel: 'Show escalation rules',
            })
            const validated = await captureCliCommand('validate', [desk.configPath])
            expect(validated.exitCode).toBe(0)
          })
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-IMPORT-032: with no spacing declared, the default scale reads a drawn length', async () => {
          const { design: _design, ...undesigned } = HARBOUR_DESK
          await freshCanvas(undesigned, async (desk) => {
            const board = await canvasBoardPath(desk.bundleDir, DASHBOARD)
            const html = await page.evaluate(
              ({ source, row }) => {
                const doc = new DOMParser().parseFromString(source, 'text/html')
                doc.querySelector(`[data-sovrium-id="${row}"]`)?.setAttribute('style', 'gap: 12px')
                return `<!doctype html>\n${doc.documentElement.outerHTML}`
              },
              { source: await readFile(board, 'utf-8'), row: dashboardNode(1) }
            )
            await writeFile(board, html, 'utf-8')
            await expectPageReport(canvasDir(desk.bundleDir), desk.configPath, ['--write'])
            const row = nodeByKey(
              (await dashboardEntryOf(desk.configPath)).components,
              'kpi-row'
            ) as {
              readonly props: { readonly className: string }
            }
            expect(row.props.className.split(' ')).toContain('gap-3')
          })
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-IMPORT-034: an edit on a dark board is an edit of its page', async () => {
          const consoleDir = join(dir, 'harbour-console')
          await mkdir(consoleDir, { recursive: true })
          const consoleConfig = await writeConfig(consoleDir, HARBOUR_CONSOLE)
          const consoleBundle = join(consoleDir, 'design-system')
          const exported = await captureCliCommand('design-system', [
            consoleConfig,
            '--format',
            'bundle',
            '--pages',
            '--state',
            'not-found:theme=dark',
            '--output',
            consoleBundle,
          ])
          expect(exported.exitCode, `${exported.stdout}${exported.stderr}`).toBe(0)
          const dark = await stateBoardOf(consoleBundle, 'not-found', 'theme=dark')
          const headingId = /<h1\b[^>]*data-sovrium-id="([^"]+)"/.exec(dark.html)?.[1] ?? ''
          await writeFile(
            join(canvasDir(consoleBundle), dark.file),
            await setStampedText(page, dark.html, headingId, 'No berth by that name'),
            'utf-8'
          )
          const report = await expectPageReport(canvasDir(consoleBundle), consoleConfig, [
            '--write',
          ])
          expect(reportPage(report, 'not-found').changes).toEqual([
            expect.objectContaining({ node: headingId, after: 'No berth by that name' }),
          ])
          expect(JSON.stringify(await readJson(consoleConfig))).toContain('No berth by that name')
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-IMPORT-033: a seeded, stated, stateful canvas comes back unchanged', async () => {
          const seededDir = join(dir, 'harbour-seeded')
          await mkdir(seededDir, { recursive: true })
          const seededConfig = await writeConfig(seededDir, HARBOUR_CONSOLE)
          await writeSeedFolder(seededDir, HARBOUR_SEED)
          const seededBundle = join(seededDir, 'design-system')
          const exported = await captureCliCommand('design-system', [
            seededConfig,
            '--format',
            'bundle',
            '--pages',
            '--seed',
            join(seededDir, 'seed'),
            '--now',
            HARBOUR_NOW,
            '--state',
            'vessel:tab=history',
            '--prototype=app',
            '--output',
            seededBundle,
          ])
          expect(exported.exitCode, `${exported.stdout}${exported.stderr}`).toBe(0)
          const before = await digestOf(seededConfig)
          const report = await expectPageReport(canvasDir(seededBundle), seededConfig, ['--write'])
          for (const entry of report.pages) expectUnchanged(report, entry.name)
          expect(report.written?.bytes).toBe(0)
          expect(await digestOf(seededConfig)).toBe(before)
        })

        // One pristine export of the desk, copied for every canvas step below.
        const pristine = await exportDesk()
        const copiedDesk = async (from: { readonly dir: string } = pristine) => {
          const copy = await scratch()
          await cp(from.dir, copy.dir, { recursive: true })
          return {
            configPath: join(copy.dir, 'app.json'),
            bundleDir: join(copy.dir, 'design-system'),
            cleanup: copy.cleanup,
          }
        }
        /** A fresh copy of the desk with the dashboard board edited, imported with --json. */
        const editedCanvas = async (
          edits: Parameters<typeof editStampedBoard>[2],
          args: readonly string[] = ['--write'],
          text = false
        ) => {
          const fresh = await copiedDesk()
          const board = await canvasBoardPath(fresh.bundleDir, DASHBOARD)
          await writeFile(
            board,
            await editStampedBoard(page, await readFile(board, 'utf-8'), edits),
            'utf-8'
          )
          const report = await expectPageReport(canvasDir(fresh.bundleDir), fresh.configPath, args)
          const printed = text
            ? await importPages(canvasDir(fresh.bundleDir), fresh.configPath)
            : { stdout: '' }
          const row = nodeByKey((await dashboardEntryOf(fresh.configPath)).components, 'kpi-row')
          await fresh.cleanup()
          return {
            dashboard: reportPage(report, DASHBOARD),
            report,
            lines: dashboardLinesOf(printed.stdout),
            row: row as {
              props: { className: string }
              responsive: { md: { props: { className: string } } }
            },
          }
        }
        const classOf = (row: { props: { className: string } }) => row.props.className.split(' ')

        await test.step('CLI-DESIGN-SYSTEM-PAGES-IMPORT-035: a styled span is named with its colour, never as no change', async () => {
          const { dashboard, lines } = await editedCanvas(
            [
              {
                id: dashboardNode(3),
                innerHtml: '<span style="color:#6737b7">Every open ticket, newest first.</span>',
              },
            ],
            [],
            true
          )
          expect(dashboard.refused).toContainEqual(
            expect.objectContaining({ node: dashboardNode(3), code: 'NOT_A_KIT_COMPONENT' })
          )
          expect(dashboard.offScale).toContainEqual(
            expect.objectContaining({ property: 'style.color', value: '#6737b7' })
          )
          expect(dashboard.changes).toEqual([])
          expect(lines).toContain(`refused NOT_A_KIT_COMPONENT at ${dashboardNode(3)}`)
          expect(lines).not.toContain('No change: the config already draws this page.')
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-IMPORT-036: a re-serialised board is no change; an unread class is named', async () => {
          const fresh = await copiedDesk()
          const board = await canvasBoardPath(fresh.bundleDir, DASHBOARD)
          const exported = await readFile(board, 'utf-8')
          await writeFile(
            board,
            (await editStampedBoard(page, exported, [])).replaceAll('><', '>\n  <'),
            'utf-8'
          )
          const unedited = await importPages(canvasDir(fresh.bundleDir), fresh.configPath)
          expect(dashboardLinesOf(unedited.stdout)).toContain(
            'No change: the config already draws this page.'
          )
          await fresh.cleanup()
          const { report } = await editedCanvas(
            [{ id: dashboardNode(3), attributes: { class: 'italic underline' } }],
            []
          )
          const named = JSON.stringify(namedEntriesOf(report, DASHBOARD, dashboardNode(3)))
          expect(named).toContain('italic')
          expect(named).toContain('underline')
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-IMPORT-037: a class-list gap and padding on the scale are written', async () => {
          const { dashboard, row } = await editedCanvas([
            {
              id: dashboardNode(1),
              attributes: { class: 'flex flex-row gap-6 p-8 md:flex md:flex-row md:gap-8 md:p-6' },
            },
          ])
          expect(dashboard.changes).toEqual([
            { node: dashboardNode(1), property: 'layout.gap', before: '1rem', after: '1.5rem' },
            { node: dashboardNode(1), property: 'layout.padding', before: '1.5rem', after: '2rem' },
          ])
          expect(classOf(row)).toEqual(['flex', 'flex-row', 'gap-6', 'p-8'])
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-IMPORT-038: a breakpoint-prefixed class goes to that breakpoint', async () => {
          const { dashboard, row } = await editedCanvas([
            {
              id: dashboardNode(1),
              attributes: { class: 'flex flex-row gap-4 p-6 md:flex md:flex-row md:gap-12 md:p-6' },
            },
          ])
          expect(dashboard.changes).toEqual([
            {
              node: dashboardNode(1),
              property: 'responsive.md.gap',
              before: '2rem',
              after: '3rem',
            },
          ])
          expect(row.responsive.md.props.className.split(' ')).toContain('gap-12')
          expect(classOf(row)).toEqual(['flex', 'flex-row', 'gap-4', 'p-6'])
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-IMPORT-039: an arbitrary class value off the scale is reported, not written', async () => {
          const { dashboard, report } = await editedCanvas([
            {
              id: dashboardNode(1),
              attributes: {
                class: 'flex flex-row gap-[13px] p-6 md:flex md:flex-row md:gap-8 md:p-6',
              },
            },
          ])
          expect(dashboard.offScale).toEqual([
            {
              node: dashboardNode(1),
              property: 'layout.gap',
              value: '13px',
              nearestToken: 'spacing.3',
            },
          ])
          expect(report.written?.bytes).toBe(0)
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-IMPORT-040: style wins over class over kit layout, each conflict named', async () => {
          const { dashboard, row, lines } = await editedCanvas(
            [
              {
                id: dashboardNode(1),
                attributes: {
                  class: 'flex flex-row gap-6 p-8 md:flex md:flex-row md:gap-8 md:p-6',
                  style: 'gap: 2rem',
                },
              },
            ],
            ['--write'],
            true
          )
          expect(classOf(row)).toEqual(['flex', 'flex-row', 'gap-8', 'p-8'])
          expect(dashboard.conflicts).toEqual([
            {
              node: dashboardNode(1),
              property: 'layout.gap',
              kept: 'style',
              overridden: ['class', 'data-kit-layout'],
              value: '2rem',
            },
            {
              node: dashboardNode(1),
              property: 'layout.padding',
              kept: 'class',
              overridden: ['data-kit-layout'],
              value: '2rem',
            },
          ])
          expect(lines).toMatch(/layout\.gap.*style.*class/)
        })

        // The desk with colour and type tokens of its own, exported once and copied per step.
        const tokenDesk = await scratch()
        await expectPagesExport(await writeConfig(tokenDesk.dir, TOKEN_DESK), tokenDesk.dir)

        await test.step("CLI-DESIGN-SYSTEM-PAGES-IMPORT-041: a colour or type size on a token is written as the token's class", async () => {
          const desk = await copiedDesk(tokenDesk)
          const board = await canvasBoardPath(desk.bundleDir, DASHBOARD)
          await writeFile(
            board,
            await editStampedBoard(page, await readFile(board, 'utf-8'), [
              { id: dashboardNode(1), attributes: { style: 'background: #f1f3f5' } },
              {
                id: dashboardNode(3),
                attributes: { style: 'color: var(--primary); font-size: 1.25rem' },
              },
            ]),
            'utf-8'
          )
          const report = await expectPageReport(canvasDir(desk.bundleDir), desk.configPath, [
            '--write',
          ])
          expect(reportPage(report, DASHBOARD).offScale).toEqual([])
          const entry = await dashboardEntryOf(desk.configPath)
          const intro = nodeByKey(entry.components, 'intro') as { props: { className: string } }
          expect(intro.props.className.split(' ')).toEqual(['text-primary', 'text-lead'])
          const row = nodeByKey(entry.components, 'kpi-row') as { props: { className: string } }
          expect(row.props.className.split(' ')).toContain('bg-muted')
          await desk.cleanup()
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-IMPORT-042: a colour on no token is reported with the nearest one', async () => {
          const desk = await copiedDesk(tokenDesk)
          const board = await canvasBoardPath(desk.bundleDir, DASHBOARD)
          await writeFile(
            board,
            await editStampedBoard(page, await readFile(board, 'utf-8'), [
              { id: dashboardNode(3), attributes: { style: 'color: #123456' } },
            ]),
            'utf-8'
          )
          const report = await expectPageReport(canvasDir(desk.bundleDir), desk.configPath, [
            '--write',
          ])
          expect(reportPage(report, DASHBOARD).offScale).toEqual([
            expect.objectContaining({ property: 'style.color', value: '#123456' }),
          ])
          expect(report.written?.bytes).toBe(0)
          await desk.cleanup()
        })

        await test.step("CLI-DESIGN-SYSTEM-PAGES-IMPORT-043: --tokens writes a canvas colour to a JSON config's design", async () => {
          const desk = await copiedDesk(tokenDesk)
          const tokensPath = join(canvasDir(desk.bundleDir), 'ds', 'harbour-desk', 'tokens.json')
          const tokens = (await readJson(tokensPath)) as {
            color: { tokens: { name: string; value: Record<string, string> }[] }
          }
          for (const token of tokens.color.tokens) {
            if (token.name === 'primary') token.value = { ...token.value, light: '#1c3faa' }
          }
          await writeFile(tokensPath, JSON.stringify(tokens, null, 2), 'utf-8')
          const report = await expectPageReport(canvasDir(desk.bundleDir), desk.configPath, [
            '--tokens',
            '--write',
          ])
          expect(report.tokens).toEqual({
            changes: [{ token: 'primary', theme: 'light', before: '#3b5bdb', after: '#1c3faa' }],
            written: true,
          })
          const config = (await readJson(desk.configPath)) as typeof TOKEN_DESK
          expect(config.design.colors.primary).toBe('#1c3faa')
          await desk.cleanup()
        })

        await tokenDesk.cleanup()

        await test.step('CLI-DESIGN-SYSTEM-PAGES-IMPORT-044: with --new-pages, a board of an undeclared page is a new page', async () => {
          const desk = await copiedDesk()
          await addCanvasBoard(page, desk.bundleDir, {
            file: 'usage/Usage.dc.html',
            page: 'usage',
            mainHtml: '<h1 data-kit="text">Usage</h1><p data-kit="text">Seats used: 14 of 20.</p>',
          })
          const skipped = await expectPageReport(canvasDir(desk.bundleDir), desk.configPath)
          expect(skipped.skipped).toEqual([
            expect.objectContaining({ drawing: 'usage/Usage.dc.html' }),
          ])
          const report = await expectPageReport(canvasDir(desk.bundleDir), desk.configPath, [
            '--new-pages',
            '--write',
          ])
          expect(reportPage(report, 'usage').created).toEqual({ path: '/usage' })
          expect(reportPage(report, 'usage').added.map((addition) => addition.type)).toEqual([
            'text',
            'text',
          ])
          const validated = await captureCliCommand('validate', [desk.configPath])
          expect(validated.exitCode, validated.stdout + validated.stderr).toBe(0)
          await desk.cleanup()
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-IMPORT-045: a new board takes its data-sovrium-path and the access of its data-sovrium-like', async () => {
          const signed = await scratch()
          const signedConfig = await writeConfig(signed.dir, SIGNED_IN_DESK)
          const signedBundle = await expectPagesExport(signedConfig, signed.dir)
          await addCanvasBoard(page, signedBundle, {
            file: 'usage/Usage.dc.html',
            page: 'usage',
            rootAttributes: {
              'data-sovrium-path': '/settings/usage',
              'data-sovrium-like': SETTINGS,
            },
            mainHtml: '<h1 data-kit="text">Seat usage</h1>',
          })
          const report = await expectPageReport(canvasDir(signedBundle), signedConfig, [
            '--new-pages',
            '--write',
          ])
          expect(reportPage(report, 'usage').created).toEqual({
            path: '/settings/usage',
            like: SETTINGS,
          })
          const config = (await readJson(signedConfig)) as {
            pages: { name: string; access?: unknown }[]
          }
          expect(config.pages.find((entry) => entry.name === 'usage')?.access).toEqual({
            require: ['admin'],
            redirectTo: '/login',
          })
          await signed.cleanup()
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-IMPORT-046: a new board on a taken path is refused by name, nothing written', async () => {
          const desk = await copiedDesk()
          const before = await digestOf(desk.configPath)
          await addCanvasBoard(page, desk.bundleDir, {
            file: 'overview/Overview.dc.html',
            page: 'overview',
            rootAttributes: { 'data-sovrium-path': '/dashboard' },
            mainHtml: '<h1 data-kit="text">Overview</h1>',
          })
          const result = await importPages(canvasDir(desk.bundleDir), desk.configPath, [
            '--new-pages',
            '--write',
          ])
          expect(result.exitCode).toBe(1)
          expect(result.stdout + result.stderr).toContain('overview/Overview.dc.html')
          expect(result.stdout + result.stderr).toContain('/dashboard')
          expect(await digestOf(desk.configPath)).toBe(before)
          await desk.cleanup()
        })

        await pristine.cleanup()

        await test.step('CLI-DESIGN-SYSTEM-PAGES-IMPORT-047: a TypeScript literal is rewritten in place, on its line only', async () => {
          const literal = await scratch()
          const desk = await exportLiteralDesk(literal.dir)
          const board = await canvasBoardPath(desk.bundleDir, DASHBOARD)
          await writeFile(
            board,
            await setStampedText(
              page,
              await readFile(board, 'utf-8'),
              dashboardNode(1),
              'All open tickets, oldest first.'
            ),
            'utf-8'
          )
          const report = await expectPageReport(canvasDir(desk.bundleDir), desk.configPath, [
            '--write',
          ])
          const line = lineOf(LITERAL_DESK_TS, 'Every open ticket, newest first.')
          expect(report.written?.literals).toEqual([
            {
              file: 'app.ts',
              line,
              before: 'Every open ticket, newest first.',
              after: 'All open tickets, oldest first.',
            },
          ])
          const after = (await readFile(desk.configPath, 'utf-8')).split('\n')
          const differing = LITERAL_DESK_TS.split('\n').flatMap((text, index) =>
            after[index] === text ? [] : [index + 1]
          )
          expect(differing).toEqual([line])
          const again = await expectPageReport(canvasDir(desk.bundleDir), desk.configPath, [
            '--write',
          ])
          expect(again.written?.bytes).toBe(0)
          await literal.cleanup()
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-IMPORT-048: a computed TypeScript value is refused with its file and line', async () => {
          const literal = await scratch()
          const desk = await exportLiteralDesk(literal.dir)
          const board = await canvasBoardPath(desk.bundleDir, DASHBOARD)
          const counted = await setStampedText(
            page,
            await readFile(board, 'utf-8'),
            dashboardNode(2),
            '40 tickets are open'
          )
          await writeFile(
            board,
            await setStampedText(page, counted, dashboardNode(3), 'Support answers by morning.'),
            'utf-8'
          )
          const report = await expectPageReport(canvasDir(desk.bundleDir), desk.configPath, [
            '--write',
          ])
          expect(reportPage(report, DASHBOARD).refused).toEqual([
            expect.objectContaining({
              code: 'NOT_A_LITERAL',
              reason: expect.stringContaining(
                `app.ts:${lineOf(LITERAL_DESK_TS, 'OPEN_COUNT} tickets are open')}`
              ),
            }),
            expect.objectContaining({
              code: 'NOT_A_LITERAL',
              reason: expect.stringContaining(
                `shell.ts:${lineOf(DESK_SHELL_TS, 'Harbour desk support runs around the clock.')}`
              ),
            }),
          ])
          expect(await readFile(desk.configPath, 'utf-8')).toBe(LITERAL_DESK_TS)
          expect(report.written?.sidecars ?? []).toEqual([])
          await literal.cleanup()
        })

        await test.step('CLI-DESIGN-SYSTEM-PAGES-IMPORT-049: an edited literal keeps the space it starts or ends with', async () => {
          const spaced = await scratch()
          const sentencePath = await writeConfig(spaced.dir, SPACED_SENTENCE)
          const sentenceBundle = await expectPagesExport(sentencePath, spaced.dir)
          const board = await canvasBoardPath(sentenceBundle, SENTENCE_PAGE)
          const first = await setStampedText(
            page,
            await readFile(board, 'utf-8'),
            sentenceNode(0),
            'guided '
          )
          await writeFile(
            board,
            await setStampedText(page, first, sentenceNode(2), ' last year'),
            'utf-8'
          )
          const report = await expectPageReport(canvasDir(sentenceBundle), sentencePath, [
            '--dry-run',
          ])
          expect(reportPage(report, SENTENCE_PAGE).changes.map((change) => change.after)).toEqual([
            'guided ',
            ' last year',
          ])
          await expectPageReport(canvasDir(sentenceBundle), sentencePath, ['--write'])
          const written = (await readJson(sentencePath)) as typeof SPACED_SENTENCE
          expect(written.pages[0]?.components[0]?.children.map((span) => span.content)).toEqual([
            'guided ',
            '70 clients',
            ' last year',
          ])
          await spaced.cleanup()
        })
      } finally {
        await cleanup()
      }
    }
  )
})
