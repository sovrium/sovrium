/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { designSystemImportReportSchema } from '@/domain/models/app/design/adapters/import/design-import-report'
import { captureCliCommand, startCliWithConfigFile } from '@/specs/fixtures/cli'
import { readConfigText } from '@/specs/helpers/app-layout'
import {
  BASE_CONFIG,
  CONFIG_WITH_ONBOARDING,
  PAGE_FACTS,
  PINNED_SAMPLES,
  REAL_SCALE_CONFIG,
  RETOOL_SAMPLE,
  RETOOL_BINDINGS,
  TOKEN_TEXT,
  WEBFLOW_JOURNAL_IMAGE,
  WEBFLOW_JOURNAL_OUTSIDE_IMAGE,
  WEBFLOW_JOURNAL_REMOTE_IMAGE,
  WEBFLOW_PAGES,
  WEBFLOW_SITE_CSS,
  WEBFLOW_SITE_STYLESHEET,
  depthOf,
  expectPagesReport,
  listTree,
  nodesOf,
  pageNamed,
  readConfig,
  runImport,
  workspace,
  writeNotionExport,
  writeNotionTokenTextExport,
  writeRetoolJsonExport,
  writeRetoolTokenTextZip,
  writeRetoolToolscriptZip,
  writeRetoolYamlExport,
  writeWebflowJournalExport,
  writeWebflowSiteExport,
  writeWebflowTokenTextExport,
  zipPinnedSample,
} from './_page-exports'

/** The Notion HTML sample, zipped under the name Notion gives the archive (fact a7b). */
const NOTION_HTML_ZIP = 'Export-b0a70000-0000-4000-8000-0000000000e1-Part-1.zip'

/** The pages the Notion HTML sample becomes, in the order they are written. */
const NOTION_HTML_PAGES = [
  { name: 'library-handbook', path: '/library-handbook' },
  { name: 'boat-photos', path: '/library-handbook/boat-photos' },
  { name: 'care-guide', path: '/library-handbook/care-guide' },
  { name: 'lending-rules', path: '/library-handbook/lending-rules' },
]

/** The Notion Markdown & CSV sample, pinned unpacked beside the HTML one. */
const NOTION_MARKDOWN_SAMPLE = join(PAGE_FACTS, 'notion', '2026-10-19', 'export-sample', 'markdown')
const NOTION_MARKDOWN_ZIP = 'Export-b0a70000-0000-4000-8000-0000000000e2-Part-1.zip'

/**
 * E2E Tests for `sovrium import` — pages
 *
 * Source: docs/user-stories/as-developer/cli/import/pages.md
 *
 * The pages of a site or app built in another tool become NEW Sovrium pages:
 * read from the export file the operator downloaded (never a connection),
 * mapped through one committed table per source, written with fresh node
 * keys, wired to nothing. Every binding, every unmapped component and every
 * off-scale value is reported instead of approximated.
 *
 * Decision: ADR-022 amendment A14, pages part, bounds 1–6.
 *
 * Licensed exports, and samples written here in a tool's shape, are pinned under
 * each source's `export-sample/` and packed into the archive the tool exports at test time (`zipPinnedSample`).
 * Hand-made exports in `_page-exports.ts` cover what no pinned sample carries.
 */

test.describe('US-CLI-IMPORT-PAGES: sovrium import — pages', () => {
  test(
    'CLI-IMPORT-PAGES-001: Each page of a Webflow site export becomes a new page with fresh node keys',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a Webflow site export of three pages, and a config with no page
      const ws = await workspace()
      try {
        const zip = await writeWebflowSiteExport(ws.dir)

        // WHEN: it is written
        const { report, pages } = await expectPagesReport(ws, [zip, '--write'])

        // THEN: the report names the source and the facts it was read against
        expect(report.source.tool).toBe('webflow')
        expect(pages.source).toBe('webflow')
        expect(pages.facts).toBe('webflow/2.2.2')

        // AND: one new page per exported HTML file, in export order
        expect(pages.created.map(({ name, path, file }) => ({ name, path, file }))).toEqual([
          { name: 'home', path: '/', file: WEBFLOW_PAGES.home },
          { name: 'about', path: '/about', file: WEBFLOW_PAGES.about },
          { name: 'contact', path: '/contact', file: WEBFLOW_PAGES.contact },
        ])

        // AND: every node of every written page carries a key, unique within its page
        const config = await readConfig(ws.configPath)
        for (const name of ['home', 'about', 'contact']) {
          const keys = nodesOf(pageNamed(config, name)).map((node) => node.key)
          expect(
            keys.every((key) => typeof key === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(key))
          ).toBe(true)
          expect(new Set(keys).size).toBe(keys.length)
        }

        // AND: the home hero is a container holding the h1, the paragraph and the button
        const home = pageNamed(config, 'home')
        const types = nodesOf(home).map((node) => node.type)
        expect(types).toContain('container')
        const heading = nodesOf(home).find((node) => node.content === 'Harbour Studio')
        expect(heading).toMatchObject({ type: 'text', element: 'h1' })
        expect(nodesOf(home).find((node) => node.content === 'Book a mooring')?.type).toBe('button')

        // AND: the structure the report records is the structure that was written
        const structure = pages.structure.find((entry) => entry.page === 'home')
        expect(structure?.nodes).toBe(nodesOf(home).length)
        expect(structure?.depth).toBe(depthOf(home.components))
        expect(structure?.types['text']).toBe(nodesOf(home).filter((n) => n.type === 'text').length)
      } finally {
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-PAGES-002: A Retool classic ToolScript app becomes a new page with fresh node keys',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a ToolScript ZIP whose main.rsx holds a customers panel
      // The ZIP follows the pinned ToolScript sample: `<App>` including one `<Screen>` file
      const ws = await workspace()
      try {
        const zip = await writeRetoolToolscriptZip(ws.dir)

        // WHEN: it is written, naming the tool (a ToolScript ZIP has no signature to detect)
        const { pages } = await expectPagesReport(ws, [zip, '--from', 'retool-classic', '--write'])

        // THEN: the app is one new page, read from the screen file main.rsx includes
        expect(pages.source).toBe('retool-classic')
        expect(pages.facts).toBe('retool/classic-2026-10-19')
        expect(pages.created).toHaveLength(1)
        expect(pages.created[0]?.file).toBe('src/customers.rsx')

        // AND: the panel is a container holding the title, a table and a button, each keyed
        const page = pageNamed(await readConfig(ws.configPath), pages.created[0]?.name ?? '')
        const [panel] = page.components
        expect(panel?.type).toBe('container')
        const nodes = nodesOf(page)
        expect(nodes.find((node) => node.content === 'Customers')?.type).toBe('text')
        expect(nodes.filter((node) => node.type === 'table')).toHaveLength(1)
        expect(nodes.find((node) => node.content === 'Refresh list')?.type).toBe('button')
        const keys = nodes.map((node) => node.key)
        expect(keys.every((key) => typeof key === 'string')).toBe(true)
        expect(new Set(keys).size).toBe(keys.length)
      } finally {
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-PAGES-003: Each page of a Notion export becomes a new page, and a sub-page becomes its own page linked by its path',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a Notion HTML export: a workspace page and its three sub-pages
      const ws = await workspace()
      try {
        const zip = await zipPinnedSample(PINNED_SAMPLES.notionHtml, ws.dir, NOTION_HTML_ZIP)

        // WHEN: it is written
        const { report, pages } = await expectPagesReport(ws, [zip, '--write'])

        // THEN: four new pages, the sub-pages under their parent's path, the workspace index not one of them
        expect(report.source.tool).toBe('notion')
        expect(pages.facts).toBe('notion/2026-10-19')
        expect(pages.created.map(({ name, path }) => ({ name, path }))).toEqual(NOTION_HTML_PAGES)

        // AND: the blocks the table holds became their kit types, counted across the pages
        const types = pages.structure.reduce<Record<string, number>>(
          (all, page) =>
            Object.entries(page.types).reduce(
              (acc, [type, count]) => ({ ...acc, [type]: (acc[type] ?? 0) + count }),
              all
            ),
          {}
        )
        expect(types).toEqual({
          text: 73,
          link: 5,
          separator: 10,
          toc: 1,
          collapsible: 4,
          code: 2,
          alert: 9,
          image: 1,
        })

        // AND: the block reference keeps its headings as text nodes at their element
        const config = await readConfig(ws.configPath)
        const reference = nodesOf(pageNamed(config, 'care-guide'))
        expect(reference.find((node) => node.content === 'Care Guide')).toMatchObject({
          type: 'text',
          element: 'h1',
        })
        expect(reference.find((node) => node.content === 'Spring Inspection')).toMatchObject({
          type: 'text',
          element: 'h2',
        })

        // AND: the workspace page links each sub-page from where it sat, by its migrated path
        const links = nodesOf(pageNamed(config, 'library-handbook')).filter(
          (node) => node.type === 'link'
        )
        expect(links.map((node) => node.props?.href)).toEqual([
          '/library-handbook/care-guide',
          '/library-handbook/lending-rules',
          '/library-handbook/boat-photos',
        ])

        // AND: lists, equations, attachments, a bookmark and an embed are reported, never drawn
        const unmapped = pages.unmapped.reduce<Record<string, number>>(
          (counts, item) => ({ ...counts, [item.component]: (counts[item.component] ?? 0) + 1 }),
          {}
        )
        expect(unmapped).toEqual({
          file: 5,
          to_do: 1,
          bulleted_list_item: 45,
          numbered_list_item: 5,
          equation: 5,
          bookmark: 1,
          embed: 1,
        })

        // AND: the five attached files are named for the operator to carry
        expect(pages.leftBehind.map((item) => item.what)).toEqual(
          expect.arrayContaining(['Attached file: red-rowing-boat.jpg'])
        )
        expect(pages.leftBehind).toHaveLength(5)
      } finally {
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-PAGES-018: A Webflow CMS collection CSV imports as a table and never reaches the page converter',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a Webflow CMS Collection CSV, the export of a site's FAQ collection
      const ws = await workspace()
      try {
        // WHEN: it is previewed
        const result = await runImport(ws, [PINNED_SAMPLES.webflowCms, '--json'])

        // THEN: it is read as a Webflow table export, with no pages section at all
        expect(result.exitCode, result.stderr).toBe(0)
        const report = JSON.parse(result.stdout) as {
          readonly source: { readonly tool: string }
          readonly tables?: { readonly created: readonly unknown[] }
          readonly pages?: unknown
        }
        expect(report.source.tool).toBe('webflow')
        expect(report.tables?.created).toHaveLength(1)
        expect(report.pages).toBeUndefined()
      } finally {
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-PAGES-019: A real Retool JSON app export is refused for the right reason, naming the ToolScript ZIP Retool Cloud exports',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a real Retool classic JSON app export, its appState Transit-encoded (fact a3)
      const ws = await workspace()
      try {
        const before = await listTree(ws.dir)

        // WHEN: it is imported as a Retool classic app
        const result = await runImport(ws, [
          PINNED_SAMPLES.retoolJson,
          '--from',
          'retool-classic',
          '--write',
        ])

        // THEN: it is refused because it is the JSON export, not because Retool pages wait
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toMatch(/JSON/)
        expect(result.stderr).not.toContain('deferred')

        // AND: it names the export to make instead, which Retool Cloud offers too
        expect(result.stderr).toContain('ToolScript')
        expect(result.stderr).toContain('Retool Cloud')
        expect(await listTree(ws.dir)).toEqual(before)
      } finally {
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-PAGES-020: The page of a Webflow site export becomes a new page with fresh keys, its scripts never carried',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a Webflow code export of one page, packed as Webflow hands it over
      const ws = await workspace()
      try {
        const zip = await zipPinnedSample(PINNED_SAMPLES.webflowSite, ws.dir, 'lending.webflow.zip')

        // WHEN: it is written
        const { report, pages } = await expectPagesReport(ws, [zip, '--write'])

        // THEN: index.html is the home page at the root
        expect(report.source.tool).toBe('webflow')
        expect(pages.created.map(({ name, path, file }) => ({ name, path, file }))).toEqual([
          { name: 'home', path: '/', file: 'index.html' },
        ])

        // AND: every node is keyed, once per page
        const home = pageNamed(await readConfig(ws.configPath), 'home')
        const keys = nodesOf(home).map((node) => node.key)
        expect(keys.every((key) => typeof key === 'string')).toBe(true)
        expect(new Set(keys).size).toBe(keys.length)

        // AND: a Text Block's copy arrives as a text node, its section as a container
        expect(
          nodesOf(home).find((node) => node.content === 'Checked before every loan')?.type
        ).toBe('text')
        expect(nodesOf(home).map((node) => node.type)).toContain('container')

        // AND: the dropdowns, which the Webflow table does not hold, are reported where they sat
        expect(pages.unmapped).toContainEqual(
          expect.objectContaining({
            page: 'home',
            component: 'DropdownWrapper',
            reason: 'not-in-table',
          })
        )

        // AND: no script, inline or from Webflow's CDN, reached the config
        const written = await readConfigText(ws.configPath)
        expect(written).not.toContain('<script')
        expect(written).not.toContain('cloudfront.net')
      } finally {
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-PAGES-021: A gap of the Webflow site that sits on no spacing step is reported, and one that does is written',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the pinned site export, whose stylesheet writes its gaps as grid-row-gap and
      // grid-column-gap, in a config whose scale holds every one of them but 30px and 98px
      const ws = await workspace(REAL_SCALE_CONFIG)
      try {
        const zip = await zipPinnedSample(PINNED_SAMPLES.webflowSite, ws.dir, 'lending.webflow.zip')

        // WHEN: it is written
        const { pages } = await expectPagesReport(ws, [zip, '--write'])

        // THEN: the 98px gap is reported off the scale with the step to snap to
        expect(pages.offScale).toContainEqual(
          expect.objectContaining({
            page: 'home',
            property: 'gap',
            value: '98px',
            nearestToken: 'spacing.25',
          })
        )

        // AND: only values the scale does not hold are reported
        const onScale = [
          '2px',
          '4px',
          '8px',
          '10px',
          '12px',
          '16px',
          '24px',
          '28px',
          '32px',
          '40px',
          '56px',
          '64px',
          '72px',
          '100px',
        ]
        for (const entry of pages.offScale) expect(onScale).not.toContain(entry.value)

        // AND: a 16px gap was written as its step
        const home = pageNamed(await readConfig(ws.configPath), 'home')
        const classes = nodesOf(home).flatMap((node) => node.props?.className?.split(' ') ?? [])
        expect(classes).toContain('gap-4')
      } finally {
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-PAGES-022: A Webflow site whose stylesheet declares no Variables names no token stylesheet',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the pinned site export, whose site stylesheet declares no custom property
      const ws = await workspace()
      try {
        const css = await readFile(
          join(PINNED_SAMPLES.webflowSite, 'css', 'lending-a1b2c3.webflow.css'),
          'utf-8'
        )
        expect(css).not.toMatch(/(?:^|[;{\s])--[\w-]+\s*:/)
        const zip = await zipPinnedSample(PINNED_SAMPLES.webflowSite, ws.dir, 'lending.webflow.zip')

        // WHEN: it is previewed
        const { pages } = await expectPagesReport(ws, [zip])

        // THEN: the report points at no token stylesheet rather than an empty one
        expect(pages.tokens).toBeUndefined()
      } finally {
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-PAGES-023: Each screen of a real Retool ToolScript app becomes a new page, its components mapped and the rest reported',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a real ToolScript export of an inventory app: two screens and a shared header
      const ws = await workspace()
      try {
        const zip = await zipPinnedSample(
          PINNED_SAMPLES.retoolToolscript,
          ws.dir,
          'inventory.toolscript.zip'
        )

        // WHEN: it is written
        const { pages } = await expectPagesReport(ws, [zip, '--from', 'retool-classic', '--write'])

        // THEN: one new page per screen, in main.rsx's order, each at its own path
        expect(pages.created.map(({ name, path, file }) => ({ name, path, file }))).toEqual(
          RETOOL_SAMPLE.pages
        )

        // AND: the inventory screen's tabbed container is a tab set holding the table
        const config = await readConfig(ws.configPath)
        const inventory = nodesOf(pageNamed(config, 'inventory')).map((node) => node.type)
        expect(inventory).toContain('tabs')
        expect(inventory.filter((type) => type === 'table')).toHaveLength(1)

        // AND: the two charts and the header's navigation are reported, never drawn
        const reported = pages.unmapped.map((entry) => entry.component)
        expect(reported.filter((component) => component === 'Chart')).toHaveLength(2)
        expect(reported).toContain('Navigation')
        expect(inventory).not.toContain('chart')

        // AND: the add-inventory form is an unbound form node holding its six fields and Submit
        const add = nodesOf(pageNamed(config, 'add-inventory'))
        const form = add.find((node) => node.type === 'form')
        expect(form?.formRef).toBeUndefined()
        expect(add.find((node) => node.content === 'Submit')?.type).toBe('button')
      } finally {
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-PAGES-024: The expressions of a real Retool app are listed verbatim and none reaches the config',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the real ToolScript export, whose table, select and charts read queries
      const ws = await workspace()
      try {
        const zip = await zipPinnedSample(
          PINNED_SAMPLES.retoolToolscript,
          ws.dir,
          'inventory.toolscript.zip'
        )

        // WHEN: it is written
        const { pages } = await expectPagesReport(ws, [zip, '--from', 'retool-classic', '--write'])

        // THEN: the table's and the location select's expressions are listed exactly as written
        expect(pages.unbound).toContainEqual(
          expect.objectContaining({
            page: 'inventory',
            component: 'Table',
            expression: RETOOL_SAMPLE.bindings.table,
          })
        )
        expect(pages.unbound).toContainEqual(
          expect.objectContaining({
            page: 'add-inventory',
            component: 'Select',
            expression: RETOOL_SAMPLE.bindings.locations,
          })
        )

        // AND: only Retool expressions are listed: a JSX object prop such as
        // `editableOptions={{ showStepper: true }}` is not a binding
        for (const entry of pages.unbound) {
          expect(entry.expression).not.toContain('showStepper')
          expect(entry.expression).toContain('{{')
        }

        // AND: the written config holds no Retool expression and no data source
        const written = await readConfigText(ws.configPath)
        expect(written).not.toContain('{{')
        const tables = nodesOf(pageNamed(await readConfig(ws.configPath), 'inventory')).filter(
          (n) => n.type === 'table'
        )
        expect(tables[0]?.dataSource).toBeUndefined()
      } finally {
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-PAGES-025: A real Retool screen’s grid positions order its nodes and align them, and its row heights are never carried',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the real ToolScript export, whose .positions place the add-inventory form's six
      // fields one per row at full width and its Submit button in the footer's last four columns
      const ws = await workspace()
      try {
        const zip = await zipPinnedSample(
          PINNED_SAMPLES.retoolToolscript,
          ws.dir,
          'inventory.toolscript.zip'
        )

        // WHEN: it is written
        await expectPagesReport(ws, [zip, '--from', 'retool-classic', '--write'])

        // THEN: the form's fields follow their grid rows
        const add = pageNamed(await readConfig(ws.configPath), 'add-inventory')
        const fieldTypes = new Set<string>(RETOOL_SAMPLE.formFields)
        expect(
          nodesOf(add)
            .filter((node) => fieldTypes.has(node.type))
            .map((node) => node.type)
        ).toEqual([...RETOOL_SAMPLE.formFields])

        // AND: the Submit button, alone at the right end of its row, is aligned to the end
        const row = nodesOf(add).find((node) =>
          node.children?.some((child) => child.content === 'Submit')
        )
        expect(row?.props?.className?.split(' ')).toContain('justify-end')

        // AND: no node carries a height: Retool's rows have no published pixel height (fact c5)
        for (const node of nodesOf(add)) {
          expect(node.props?.className ?? '').not.toMatch(/(?:^|\s)h-/)
        }
      } finally {
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-PAGES-004: A migrated page whose name the config already holds is refused and the existing page is never touched',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a config that already holds a hand-written `onboarding` page, and a Notion
      // export whose handbook has an onboarding sub-page (Notion is the one page source
      // whose pinned sample shapes the hand-made export)
      const ws = await workspace(CONFIG_WITH_ONBOARDING)
      try {
        const zip = await writeNotionExport(ws.dir)
        const before = await readFile(ws.configPath, 'utf-8')

        // WHEN: the export is previewed
        const { pages } = await expectPagesReport(ws, [zip])

        // THEN: the onboarding page is refused, naming the collision, and the handbook would be created
        expect(pages.refused).toEqual([
          expect.objectContaining({ page: 'onboarding', reason: 'page-name-collision' }),
        ])
        expect(pages.created.map((page) => page.name)).toEqual(['team-handbook'])

        // WHEN: it is written
        const written = await runImport(ws, [zip, '--write'])

        // THEN: the write is refused naming the page, and the config is byte for byte what it was
        expect(written.exitCode).toBe(1)
        expect(written.stderr).toContain('onboarding')
        expect(await readFile(ws.configPath, 'utf-8')).toBe(before)
      } finally {
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-PAGES-005: A foreign binding is never translated: its node arrives unbound and the expression is listed verbatim',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a ToolScript app whose table reads `{{ getCustomers.data }}`
      const ws = await workspace()
      try {
        const zip = await writeRetoolToolscriptZip(ws.dir)

        // WHEN: it is written
        const { pages } = await expectPagesReport(ws, [zip, '--from', 'retool-classic', '--write'])

        // THEN: the table's expression is listed exactly as the export holds it, with its node
        const table = pages.unbound.find((entry) => entry.component === 'Table')
        expect(table?.expression).toBe(RETOOL_BINDINGS.table)
        expect(table?.node).toMatch(/^[a-z0-9-]+:\/components\//)

        // AND: the written table node carries no data source at all
        const page = pageNamed(await readConfig(ws.configPath), table?.page ?? '')
        const tables = nodesOf(page).filter((node) => node.type === 'table')
        expect(tables).toHaveLength(1)
        expect(tables[0]?.dataSource).toBeUndefined()

        // AND: no Retool expression reached the config
        expect(await readConfigText(ws.configPath)).not.toContain('{{')
      } finally {
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-PAGES-006: A component the mapping table does not hold is reported where it sat, and nothing is drawn for it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a ToolScript app holding a chart, and a key-value list fed by a binding
      const ws = await workspace()
      try {
        const zip = await writeRetoolToolscriptZip(ws.dir)

        // WHEN: it is written
        const { pages } = await expectPagesReport(ws, [zip, '--from', 'retool-classic', '--write'])

        // THEN: the chart is reported as having no row in the table
        expect(pages.unmapped).toContainEqual(
          expect.objectContaining({ component: 'Chart', reason: 'not-in-table' })
        )

        // AND: the key-value list is reported, its pairs held only by a binding, never emptied
        expect(pages.unmapped).toContainEqual(
          expect.objectContaining({
            component: 'KeyValue',
            reason: 'required-value-missing',
            missing: 'items',
          })
        )

        // AND: neither became a node: no chart and no empty description list was written
        const page = pageNamed(await readConfig(ws.configPath), pages.created[0]?.name ?? '')
        const types = nodesOf(page).map((node) => node.type)
        expect(types).not.toContain('chart')
        expect(types).not.toContain('description-list')

        // AND: a Webflow embed is never carried either
        const site = await workspace()
        try {
          const webflow = await expectPagesReport(site, [await writeWebflowSiteExport(site.dir)])
          expect(webflow.pages.unmapped).toContainEqual(
            expect.objectContaining({
              page: 'home',
              component: 'HtmlEmbed',
              reason: 'not-in-table',
            })
          )
        } finally {
          await site.cleanup()
        }
      } finally {
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-PAGES-007: A layout value off the spacing scale is reported with the nearest step and never written',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a site export whose services grid gaps by 2rem (step 8) and whose
      // call-to-action row gaps by 13px (no step), in a config whose scale is 3, 4, 6, 8, 12
      const ws = await workspace()
      try {
        const zip = await writeWebflowSiteExport(ws.dir)

        // WHEN: it is written
        const { pages } = await expectPagesReport(ws, [zip, '--write'])

        // THEN: the 13px gap is reported off the scale, with the step to snap to
        expect(pages.offScale).toEqual([
          expect.objectContaining({
            page: 'home',
            property: 'gap',
            value: '13px',
            nearestToken: 'spacing.3',
          }),
        ])

        // AND: the services grid is a three-column grid on step 8
        const home = pageNamed(await readConfig(ws.configPath), 'home')
        const grids = nodesOf(home).filter((node) => node.type === 'grid')
        expect(grids).toHaveLength(1)
        expect(grids[0]?.props?.className?.split(' ')).toEqual(
          expect.arrayContaining(['grid-cols-3', 'gap-8'])
        )
        expect(grids[0]?.children).toHaveLength(3)

        // AND: the call-to-action row is a flex row with no gap written at all
        const row = nodesOf(home).find(
          (node) =>
            node.type === 'flex' && node.children?.some((child) => child.content === 'Our story')
        )
        expect(row).toBeDefined()
        expect(row?.props?.className ?? '').not.toMatch(/(?:^|\s)gap-/)
      } finally {
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-PAGES-008: A migration creates no template and no library block',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a Notion export of a handbook and its sub-page, two pages sharing one layout
      const ws = await workspace()
      try {
        const zip = await writeNotionExport(ws.dir)

        // WHEN: it is written
        const { pages } = await expectPagesReport(ws, [zip, '--write'])

        // THEN: the report says no template was created
        expect(pages.templates.created).toBe(false)

        // AND: the config gained no `components` entry: each page is written in place
        const config = await readConfig(ws.configPath)
        expect(config.components).toBeUndefined()
        for (const name of ['team-handbook', 'onboarding']) {
          expect(JSON.stringify(pageNamed(config, name))).not.toContain('$ref')
        }
      } finally {
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-PAGES-009: A Webflow form becomes an extracted form, and the page holds a form node naming it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a site export whose contact page holds a mooring request form
      const ws = await workspace()
      try {
        const zip = await writeWebflowSiteExport(ws.dir)

        // WHEN: it is written
        const { pages } = await expectPagesReport(ws, [zip, '--write'])

        // THEN: the report pairs the contact page's form node with one extracted form
        expect(pages.forms).toHaveLength(1)
        const [entry] = pages.forms
        expect(entry?.page).toBe('contact')
        expect(entry?.form).toMatch(/^[a-z][a-z0-9-]*$/)

        // AND: the page node is a form whose formRef is that name, with no inline fields
        const config = await readConfig(ws.configPath)
        const formNodes = nodesOf(pageNamed(config, 'contact')).filter((n) => n.type === 'form')
        expect(formNodes).toHaveLength(1)
        expect(formNodes[0]?.formRef).toBe(entry?.form)
        expect(formNodes[0]?.children).toBeUndefined()

        // AND: the forms entry of that name exists, holding the four inputs in page order
        const form = config.forms?.find((candidate) => candidate.name === entry?.form)
        expect(form).toBeDefined()
        const columns = form?.fields?.map((field) => field.column ?? field.name ?? '') ?? []
        expect(columns).toHaveLength(4)
        for (const [index, input] of [/^name$/, /^email$/, /^berth.size$/, /^message$/].entries()) {
          expect(columns[index]).toMatch(input)
        }

        // AND: none of the form's inputs leaked onto the page as nodes of their own
        const types = nodesOf(pageNamed(config, 'contact')).map((node) => node.type)
        expect(types).not.toContain('input')
        expect(types).not.toContain('select')
      } finally {
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-PAGES-010: A page whose form reference resolves to no emitted form is refused, and nothing is written',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a site export with a form, imported for its pages alone, so no forms entry is emitted
      const ws = await workspace()
      try {
        const zip = await writeWebflowSiteExport(ws.dir)
        const before = await listTree(ws.dir)
        const configBefore = await readFile(ws.configPath, 'utf-8')

        // WHEN: the pages alone are written
        const result = await runImport(ws, [zip, '--only', 'pages', '--write'])

        // THEN: the write is refused naming the contact page and its dangling form
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('contact')
        expect(result.stderr).toMatch(/form/i)

        // AND: nothing was written, not even the pages that held no form
        expect(await listTree(ws.dir)).toEqual(before)
        expect(await readFile(ws.configPath, 'utf-8')).toBe(configBefore)

        // AND: the preview names the refusal as a dangling reference
        const { pages } = await expectPagesReport(ws, [zip, '--only', 'pages'])
        expect(pages.refused).toContainEqual(
          expect.objectContaining({ page: 'contact', reason: 'dangling-form-reference' })
        )
      } finally {
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-PAGES-011: A Retool JSON app export is refused: only the ToolScript ZIP is read',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the single-file JSON export of a classic app, whose structure Retool does not document
      const ws = await workspace()
      try {
        const json = await writeRetoolJsonExport(ws.dir)
        const before = await listTree(ws.dir)

        // WHEN: it is imported as a Retool classic app
        const result = await runImport(ws, [json, '--from', 'retool-classic', '--write'])

        // THEN: it is refused, pointing at the ToolScript ZIP export, with no claim about
        // Retool's documentation, and nothing is written
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('ToolScript')
        expect(result.stderr).toMatch(/JSON/)
        expect(result.stderr).not.toContain('does not document')
        expect(await listTree(ws.dir)).toEqual(before)
      } finally {
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-PAGES-012: A Retool export from before ToolScript is refused, naming the version the import reads',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an app export serialised as YAML, the format Retool used before ToolScript
      const ws = await workspace()
      try {
        const zip = await writeRetoolYamlExport(ws.dir)
        const before = await listTree(ws.dir)

        // WHEN: it is imported as a Retool classic app
        const result = await runImport(ws, [zip, '--from', 'retool-classic', '--write'])

        // THEN: it is refused, naming ToolScript and the self-hosted release that writes it,
        // and saying what the import needs rather than dating the file
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('ToolScript')
        expect(result.stderr).toContain('3.6.0')
        expect(result.stderr).toContain('main.rsx')
        expect(result.stderr).not.toContain('from before ToolScript')
        expect(await listTree(ws.dir)).toEqual(before)
      } finally {
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-PAGES-013: A Retool export of a version the pinned facts do not describe is refused, naming the facts it was checked against',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the pinned ToolScript sample, its metadata naming a ToolScript version
      // no pinned export writes (the sample's own is 1.0.0, fact b2b)
      const ws = await workspace()
      try {
        const sample = join(ws.dir, 'sample')
        await cp(PINNED_SAMPLES.retoolToolscript, sample, { recursive: true })
        const metadataPath = join(sample, 'metadata.json')
        const metadata = (await Bun.file(metadataPath).json()) as Record<string, unknown>
        expect(metadata['toolscriptVersion']).toBe('1.0.0')
        await writeFile(metadataPath, JSON.stringify({ ...metadata, toolscriptVersion: '2.0.0' }))
        const zip = await zipPinnedSample(sample, ws.dir, 'future.toolscript.zip')

        // WHEN: it is imported
        const result = await runImport(ws, [zip, '--from', 'retool-classic'])

        // THEN: it is refused naming the facts folder the import reads, never guessed through
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('retool/classic-2026-10-19')
        expect(result.stderr).toContain('2.0.0')
      } finally {
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-PAGES-014: The whole migrated app is decoded before any file is written, and a failing decode writes nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a config already holding a page that does not validate — a component type that does not exist
      const invalid = `${BASE_CONFIG}pages:
  - name: dock-status
    path: /dock-status
    components:
      - type: tide-board
`
      const ws = await workspace(invalid)
      try {
        const zip = await writeNotionExport(ws.dir)
        const before = await listTree(ws.dir)

        // WHEN: the Notion export's pages are written into it
        const result = await runImport(ws, [zip, '--write'])

        // THEN: it is refused with the validation finding
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('tide-board')

        // AND: no page, no seed file and no .gitignore line was written
        expect(await listTree(ws.dir)).toEqual(before)
        expect(await readFile(ws.configPath, 'utf-8')).toBe(invalid)
      } finally {
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-PAGES-015: A dry run writes nothing, prints the pages section, and prints it the same way twice',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a Notion HTML export and a config with no page
      const ws = await workspace()
      try {
        const zip = await zipPinnedSample(PINNED_SAMPLES.notionHtml, ws.dir, NOTION_HTML_ZIP)
        const before = await listTree(ws.dir)
        const configBefore = await readFile(ws.configPath, 'utf-8')

        // WHEN: it is imported with no flag, then with --dry-run
        const implicit = await expectPagesReport(ws, [zip])
        const explicit = await expectPagesReport(ws, [zip, '--dry-run'])

        // THEN: both preview the same four pages and report nothing written
        expect(implicit.pages.created.map((page) => page.path)).toEqual(
          NOTION_HTML_PAGES.map((page) => page.path)
        )
        expect(implicit.report.written).toBeUndefined()

        // AND: the same export gives the same section, byte for byte
        expect(JSON.stringify(explicit.pages)).toBe(JSON.stringify(implicit.pages))

        // AND: no file appeared and the config is unchanged
        expect(await listTree(ws.dir)).toEqual(before)
        expect(await readFile(ws.configPath, 'utf-8')).toBe(configBefore)
      } finally {
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-PAGES-026: The pages of a Notion Markdown & CSV export are written, and its databases and linked views are named, never written as pages',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a Notion Markdown & CSV export, zipped in sorted order: six pages, four
      // linked database views with their title-only stubs, and a full-page database with
      // four row pages
      const ws = await workspace()
      try {
        const zip = await zipPinnedSample(NOTION_MARKDOWN_SAMPLE, ws.dir, NOTION_MARKDOWN_ZIP)

        // WHEN: it is written
        const { pages } = await expectPagesReport(ws, [zip, '--write'])

        // THEN: the six pages are written, the sub-page under its parent's path
        expect(pages.created.map((page) => page.path)).toEqual([
          '/borrowing-a-boat',
          '/borrowing-a-boat/what-to-bring',
          '/front-desk',
          '/logbook',
          '/season-plan',
          '/weekly-checklist',
        ])

        // AND: each linked view is named with no file, and the database by its every-property CSV
        expect(pages.leftBehind.map((item) => item.what)).toEqual([
          'Linked database view: Untitled',
          'Linked database view: Open requests',
          'Linked database view: Front desk views',
          'Linked database view: Untitled',
          'Database: Dock Checks, 4 row pages',
        ])
        expect(pages.leftBehind[4]?.file).toMatch(/Dock Checks [0-9a-f]{32}_all\.csv$/)

        // AND: no stub of a view and no database row reached the config
        const names = ((await readConfig(ws.configPath)).pages ?? []).map((page) => page.name)
        expect(names).not.toContain('open-requests')
        expect(names).not.toContain('today')
      } finally {
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-PAGES-016: A Webflow site’s variables are left to the CSS token import, which reads its stylesheet',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a site export whose stylesheet declares its variables on :root
      const ws = await workspace()
      try {
        const zip = await writeWebflowSiteExport(ws.dir)

        // WHEN: the site's pages are written
        const { pages } = await expectPagesReport(ws, [zip, '--write'])

        // THEN: the report names the stylesheet that holds the tokens and the command that reads it
        expect(pages.tokens?.stylesheet).toBe(WEBFLOW_SITE_STYLESHEET)
        expect(pages.tokens?.command).toContain('sovrium design-system import')

        // AND: the migration itself wrote no design: the spacing scale is the one it found
        const design = (await readConfig(ws.configPath)).design as {
          readonly colors?: unknown
          readonly spacing?: unknown
        }
        expect(design.colors).toBeUndefined()

        // WHEN: that stylesheet, unzipped, is given to the CSS token import
        const site = join(ws.dir, 'site')
        await mkdir(join(site, 'css'), { recursive: true })
        // the operator unzips the export; the CSS import reads a path, never an archive
        const stylesheet = join(site, WEBFLOW_SITE_STYLESHEET)
        await writeFile(stylesheet, WEBFLOW_SITE_CSS, 'utf-8')
        const tokens = await captureCliCommand(
          'design-system',
          ['import', stylesheet, '--from', 'css', '--config', ws.configPath, '--json'],
          { cwd: ws.dir }
        )
        expect(tokens.exitCode, tokens.stderr).toBe(0)
        const report = decodeOrThrow(designSystemImportReportSchema)(JSON.parse(tokens.stdout))

        // THEN: every variable of the site is read: placed in design with its resolved
        // value, or reported by its own name — never silently dropped
        expect(report.source.format).toBe('css')
        const resolved = { '--colors--background': '#ffffff', '--colors--text': '#0b1f2a' }
        for (const [variable, value] of Object.entries(resolved)) {
          const placed = report.changes.some((change) => change.after === value)
          const reported = report.unmapped.some((entry) => entry.token === variable)
          expect(placed || reported, variable).toBe(true)
        }

        // WHEN: a Webflow stylesheet with 145 Variables on :root is given to the same import
        const real = await captureCliCommand(
          'design-system',
          [
            'import',
            PINNED_SAMPLES.webflowVariables,
            '--from',
            'css',
            '--config',
            ws.configPath,
            '--json',
          ],
          { cwd: ws.dir }
        )
        expect(real.exitCode, real.stderr).toBe(0)
        const realReport = decodeOrThrow(designSystemImportReportSchema)(JSON.parse(real.stdout))

        // THEN: every one of its Variables is accounted for, placed in design or reported by name
        const css = await readFile(PINNED_SAMPLES.webflowVariables, 'utf-8')
        const root = /:root\s*\{([^}]*)\}/.exec(css)?.[1] ?? ''
        const declared = [...root.matchAll(/(--[\w-]+)\s*:/g)].map((match) => match[1])
        expect(declared.length).toBeGreaterThan(100)
        expect(realReport.changes.length + realReport.unmapped.length).toBe(declared.length)
      } finally {
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-PAGES-017: Airtable Interfaces is refused as a page source, with the reason it is deferred',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an export file, named as Airtable Interfaces
      const ws = await workspace()
      try {
        const zip = await writeWebflowSiteExport(ws.dir)
        const before = await listTree(ws.dir)

        // WHEN: it is imported with --from airtable-interfaces
        const result = await runImport(ws, [zip, '--from', 'airtable-interfaces'])

        // THEN: it is refused, saying what the import does not read, with no claim about Airtable
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('airtable-interfaces')
        expect(result.stderr).toContain('the import does not read Airtable Interface pages')
        expect(result.stderr).not.toMatch(/no (?:file )?export/i)
        expect(await listTree(ws.dir)).toEqual(before)
      } finally {
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-PAGES-027: Foreign text in a Notion page that reads like a page token is printed as written and reported, never resolved',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the Notion HTML sample, its workspace page opening with a paragraph
      // whose words read like a user, the app, a query parameter, a record field and a
      // translation key
      const ws = await workspace()
      try {
        const zip = await writeNotionTokenTextExport(ws.dir)

        // WHEN: it is written
        const { pages } = await expectPagesReport(ws, [zip, '--write'])

        // THEN: every token-like run is reported on the page and node it sat on
        const reported = (pages.literalTokens ?? []).filter(
          (entry) => entry.page === 'library-handbook'
        )
        expect(reported.map((entry) => entry.token).toSorted()).toEqual(
          [...TOKEN_TEXT.tokens].toSorted()
        )
        expect(new Set(reported.map((entry) => entry.node)).size).toBe(1)

        // AND: a dollar that starts no name is not a token, and is not reported
        expect(reported.map((entry) => entry.token)).not.toContain('$5')

        // WHEN: the migrated app is served and the page opened with a query parameter set
        const server = await startCliWithConfigFile(ws.configPath, { port: 0 })
        try {
          const html = await (
            await fetch(`${server.url}/library-handbook?q=injected-by-url`)
          ).text()

          // THEN: the sentence is printed exactly as the Notion author wrote it
          expect(html).toContain(TOKEN_TEXT.sentence)

          // AND: nothing was resolved: neither the app's name, nor the query parameter
          expect(html).not.toContain('injected-by-url')
          expect(html).not.toContain('Welcome harbour-studio')
        } finally {
          await server.cleanup()
        }
      } finally {
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-PAGES-028: Foreign text in a Webflow page that reads like a page token is written escaped and reported, its image text included',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a Webflow page whose heading, paragraph and image alternative text read like tokens
      const ws = await workspace()
      try {
        const zip = await writeWebflowTokenTextExport(ws.dir)

        // WHEN: it is written
        const { pages } = await expectPagesReport(ws, [zip, '--write'])

        // THEN: each run is reported, the heading's translation key and the image's app name included
        const tokens = (pages.literalTokens ?? []).map((entry) => entry.token)
        for (const token of [...TOKEN_TEXT.tokens, '$t:hero.title']) expect(tokens).toContain(token)
        expect(tokens.filter((token) => token === '$app.name')).toHaveLength(2)

        // AND: no text written onto the page can resolve: every run is in its escaped form
        expect(JSON.stringify(pageNamed(await readConfig(ws.configPath), 'home'))).not.toMatch(
          /(?<!\\\\)\$(?:currentUser|app|query|record|t)[.:]/
        )
      } finally {
        await ws.cleanup()
      }
    }
  )

  test(
    'CLI-IMPORT-PAGES-029: Literal text of a Retool app that reads like a page token is written escaped and reported, apart from its expressions',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a ToolScript app whose Text value and Button label read like tokens, beside a
      // table that reads a real Retool expression
      const ws = await workspace()
      try {
        const zip = await writeRetoolTokenTextZip(ws.dir)

        // WHEN: it is written
        const { pages } = await expectPagesReport(ws, [zip, '--from', 'retool-classic', '--write'])

        // THEN: the literal text's runs are reported, the button's translation key included
        const tokens = (pages.literalTokens ?? []).map((entry) => entry.token)
        for (const token of [...TOKEN_TEXT.tokens, '$t:save']) expect(tokens).toContain(token)

        // AND: the expression is a binding, listed unbound, and not a literal token
        expect(pages.unbound).toContainEqual(
          expect.objectContaining({ component: 'Table', expression: '{{ getOrders.data }}' })
        )
        expect(tokens.some((token) => token.includes('getOrders'))).toBe(false)

        // AND: no text written onto the page can resolve
        expect(JSON.stringify(pageNamed(await readConfig(ws.configPath), 'welcome'))).not.toMatch(
          /(?<!\\\\)\$(?:currentUser|app|query|record|t)[.:]/
        )
      } finally {
        await ws.cleanup()
      }
    }
  )

  test(
    "CLI-IMPORT-PAGES-030: A Webflow page's images are read from its place in the export: a file of the export is written from the root, an outside path and a data: URL are reported, and a URL is kept",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a Webflow site export whose journal entry sits in `journal/` and
      // draws four images: `../images/hull-survey.jpg`, a path climbing out of
      // the export, an image served from a URL and one written as a data: URL
      const ws = await workspace()
      try {
        const zip = await writeWebflowJournalExport(ws.dir)

        // WHEN: it is written
        const { pages } = await expectPagesReport(ws, [zip, '--write'])

        // THEN: the journal entry is a page at its folder's path
        expect(pages.created.map(({ name, path, file }) => ({ name, path, file }))).toContainEqual({
          name: 'journal-winter-refit',
          path: '/journal/winter-refit',
          file: 'journal/winter-refit.html',
        })

        // AND: its four images keep their order and their text alternatives; the
        // export's own image is written from the site's root, the URL is kept as
        // written, and the outside one and the data: one carry no source
        const config = await readConfig(ws.configPath)
        const images = nodesOf(pageNamed(config, 'journal-winter-refit')).filter(
          (node) => node.type === 'image'
        )
        expect(images.map((node) => ({ src: node.props?.src, alt: node.props?.alt }))).toEqual([
          { src: `/${WEBFLOW_JOURNAL_IMAGE.file}`, alt: 'A hull survey on the hard' },
          { src: undefined, alt: 'The club burgee' },
          { src: WEBFLOW_JOURNAL_REMOTE_IMAGE, alt: 'The quay at dawn' },
          { src: undefined, alt: 'A tide mark' },
        ])
        expect(JSON.stringify(config)).not.toContain('data:image')

        // AND: the report lists, for that page, the export's image file at its
        // path in the export (for `public/`), the outside path by name, and the
        // data: URL as not carried; the image served from a URL is not listed
        expect(pages.leftBehind.filter((item) => item.page === 'journal-winter-refit')).toEqual([
          {
            page: 'journal-winter-refit',
            what: 'Image file: hull-survey.jpg',
            file: WEBFLOW_JOURNAL_IMAGE.file,
          },
          {
            page: 'journal-winter-refit',
            what: `Image outside the export: ${WEBFLOW_JOURNAL_OUTSIDE_IMAGE}`,
          },
          {
            page: 'journal-winter-refit',
            what: 'Image written into the page as a data: URL, not carried',
          },
        ])

        // AND: the config it wrote is valid
        const validated = await captureCliCommand('validate', [ws.configPath])
        expect(validated.exitCode, `${validated.stdout}${validated.stderr}`).toBe(0)
      } finally {
        await ws.cleanup()
      }
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression) The file's one regression walks the criteria
  // above: the page sources the import refuses or defers, each before anything
  // is written, then a Webflow site's pages, hand-made and real, and the Notion
  // and Retool classic page migrations, each of those steps in a fresh
  // workspace.
  // ==========================================================================
  test(
    'CLI-IMPORT-PAGES-REGRESSION: A developer is told which page exports the import refuses or defers, and nothing is written',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      const ws = await workspace()
      try {
        await test.step('CLI-IMPORT-PAGES-011: a Retool JSON app export is refused, naming the ToolScript ZIP', async () => {
          const json = await writeRetoolJsonExport(ws.dir)
          const before = await listTree(ws.dir)
          const result = await runImport(ws, [json, '--from', 'retool-classic', '--write'])
          expect(result.exitCode).toBe(1)
          expect(result.stderr).toContain('ToolScript')
          expect(result.stderr).toMatch(/JSON/)
          expect(await listTree(ws.dir)).toEqual(before)
        })

        await test.step('CLI-IMPORT-PAGES-012: a pre-ToolScript export is refused, naming 3.6.0', async () => {
          const zip = await writeRetoolYamlExport(ws.dir)
          const before = await listTree(ws.dir)
          const result = await runImport(ws, [zip, '--from', 'retool-classic', '--write'])
          expect(result.exitCode).toBe(1)
          expect(result.stderr).toContain('ToolScript')
          expect(result.stderr).toContain('3.6.0')
          expect(await listTree(ws.dir)).toEqual(before)
        })

        await test.step('CLI-IMPORT-PAGES-013: a ToolScript version the pinned facts do not describe is refused', async () => {
          const sample = join(ws.dir, 'future-sample')
          await cp(PINNED_SAMPLES.retoolToolscript, sample, { recursive: true })
          const metadataPath = join(sample, 'metadata.json')
          const metadata = (await Bun.file(metadataPath).json()) as Record<string, unknown>
          await writeFile(metadataPath, JSON.stringify({ ...metadata, toolscriptVersion: '2.0.0' }))
          const zip = await zipPinnedSample(sample, ws.dir, 'future.toolscript.zip')
          const result = await runImport(ws, [zip, '--from', 'retool-classic'])
          expect(result.exitCode).toBe(1)
          expect(result.stderr).toContain('retool/classic-2026-10-19')
          expect(result.stderr).toContain('2.0.0')
        })

        await test.step('CLI-IMPORT-PAGES-019: a real Retool JSON app export is refused as JSON, naming Retool Cloud', async () => {
          const before = await listTree(ws.dir)
          const result = await runImport(ws, [
            PINNED_SAMPLES.retoolJson,
            '--from',
            'retool-classic',
            '--write',
          ])
          expect(result.exitCode).toBe(1)
          expect(result.stderr).toMatch(/JSON/)
          expect(result.stderr).not.toContain('deferred')
          expect(result.stderr).toContain('ToolScript')
          expect(result.stderr).toContain('Retool Cloud')
          expect(await listTree(ws.dir)).toEqual(before)
        })

        await test.step('CLI-IMPORT-PAGES-017: Airtable Interfaces is refused as a page source, with the reason it is deferred', async () => {
          const zip = await writeWebflowSiteExport(ws.dir)
          const before = await listTree(ws.dir)
          const result = await runImport(ws, [zip, '--from', 'airtable-interfaces'])
          expect(result.exitCode).toBe(1)
          expect(result.stderr).toContain('airtable-interfaces')
          expect(result.stderr).toContain('the import does not read Airtable Interface pages')
          expect(result.stderr).not.toMatch(/no (?:file )?export/i)
          expect(await listTree(ws.dir)).toEqual(before)
        })

        await test.step('CLI-IMPORT-PAGES-018: a Webflow CMS collection CSV is a table, not pages', async () => {
          const result = await runImport(ws, [PINNED_SAMPLES.webflowCms, '--json'])
          expect(result.exitCode, result.stderr).toBe(0)
          const report = JSON.parse(result.stdout) as { readonly pages?: unknown }
          expect(report.pages).toBeUndefined()
        })

        const site = await writeWebflowSiteExport(ws.dir)

        await test.step('CLI-IMPORT-PAGES-010: a Webflow site’s pages alone, without their form, are refused', async () => {
          const before = await listTree(ws.dir)
          const configBefore = await readFile(ws.configPath, 'utf-8')
          const result = await runImport(ws, [site, '--only', 'pages', '--write'])
          expect(result.exitCode).toBe(1)
          expect(result.stderr).toContain('contact')
          expect(await listTree(ws.dir)).toEqual(before)
          expect(await readFile(ws.configPath, 'utf-8')).toBe(configBefore)
          const { pages } = await expectPagesReport(ws, [site, '--only', 'pages'])
          expect(pages.refused).toContainEqual(
            expect.objectContaining({ page: 'contact', reason: 'dangling-form-reference' })
          )
        })

        const { pages } = await expectPagesReport(ws, [site, '--write'])
        const config = await readConfig(ws.configPath)

        await test.step('CLI-IMPORT-PAGES-001: each page of a Webflow site becomes a new page with fresh keys', async () => {
          expect(pages.created.map(({ name, path }) => ({ name, path }))).toEqual([
            { name: 'home', path: '/' },
            { name: 'about', path: '/about' },
            { name: 'contact', path: '/contact' },
          ])
          const keys = nodesOf(pageNamed(config, 'home')).map((node) => node.key)
          expect(new Set(keys).size).toBe(keys.length)
          expect(
            nodesOf(pageNamed(config, 'home')).find((node) => node.content === 'Harbour Studio')
          ).toMatchObject({ type: 'text', element: 'h1' })
        })

        await test.step('CLI-IMPORT-PAGES-007: the 13px gap is reported off the scale, the 2rem grid gap written', async () => {
          expect(pages.offScale).toEqual([
            expect.objectContaining({ property: 'gap', value: '13px', nearestToken: 'spacing.3' }),
          ])
          const grids = nodesOf(pageNamed(config, 'home')).filter((node) => node.type === 'grid')
          expect(grids[0]?.props?.className?.split(' ')).toEqual(
            expect.arrayContaining(['grid-cols-3', 'gap-8'])
          )
        })

        await test.step('CLI-IMPORT-PAGES-009: the form node names its extracted form', async () => {
          const [entry] = pages.forms
          expect(entry?.page).toBe('contact')
          const form = nodesOf(pageNamed(config, 'contact')).find((node) => node.type === 'form')
          expect(form?.formRef).toBe(entry?.form)
          const written = config.forms?.find((candidate) => candidate.name === entry?.form)
          expect(written?.fields).toHaveLength(4)
        })

        await test.step('CLI-IMPORT-PAGES-016: the stylesheet holding the Variables is named for the CSS token import', async () => {
          expect(pages.tokens?.stylesheet).toBe(WEBFLOW_SITE_STYLESHEET)
          expect(pages.tokens?.command).toContain('sovrium design-system import')
        })

        await test.step('CLI-IMPORT-PAGES-022: a Webflow site without Variables names no token stylesheet', async () => {
          const real = await workspace()
          try {
            const zip = await zipPinnedSample(
              PINNED_SAMPLES.webflowSite,
              real.dir,
              'lending.webflow.zip'
            )
            const preview = await expectPagesReport(real, [zip])
            expect(preview.pages.tokens).toBeUndefined()
          } finally {
            await real.cleanup()
          }
        })

        await test.step('CLI-IMPORT-PAGES-020: the Webflow page becomes the home page, its scripts never carried', async () => {
          const real = await workspace()
          try {
            const zip = await zipPinnedSample(
              PINNED_SAMPLES.webflowSite,
              real.dir,
              'lending.webflow.zip'
            )
            const run = await expectPagesReport(real, [zip, '--write'])
            expect(run.pages.created.map(({ name, path }) => ({ name, path }))).toEqual([
              { name: 'home', path: '/' },
            ])
            expect(run.pages.unmapped).toContainEqual(
              expect.objectContaining({ component: 'DropdownWrapper', reason: 'not-in-table' })
            )
            const written = await readConfigText(real.configPath)
            expect(written).not.toContain('<script')
            expect(written).not.toContain('cloudfront.net')
          } finally {
            await real.cleanup()
          }
        })

        await test.step('CLI-IMPORT-PAGES-021: the site’s 98px gap is reported, its 16px gap written as a step', async () => {
          const real = await workspace(REAL_SCALE_CONFIG)
          try {
            const zip = await zipPinnedSample(
              PINNED_SAMPLES.webflowSite,
              real.dir,
              'lending.webflow.zip'
            )
            const run = await expectPagesReport(real, [zip, '--write'])
            expect(run.pages.offScale).toContainEqual(
              expect.objectContaining({
                property: 'gap',
                value: '98px',
                nearestToken: 'spacing.25',
              })
            )
            const home = pageNamed(await readConfig(real.configPath), 'home')
            const classes = nodesOf(home).flatMap((node) => node.props?.className?.split(' ') ?? [])
            expect(classes).toContain('gap-4')
          } finally {
            await real.cleanup()
          }
        })

        await test.step('CLI-IMPORT-PAGES-028: a Webflow page’s token-like text is written escaped and reported, its image text included', async () => {
          const site = await workspace()
          try {
            const zip = await writeWebflowTokenTextExport(site.dir)

            const { pages } = await expectPagesReport(site, [zip, '--write'])

            const tokens = (pages.literalTokens ?? []).map((entry) => entry.token)
            for (const token of [...TOKEN_TEXT.tokens, '$t:hero.title'])
              expect(tokens).toContain(token)
            expect(tokens.filter((token) => token === '$app.name')).toHaveLength(2)

            expect(
              JSON.stringify(pageNamed(await readConfig(site.configPath), 'home'))
            ).not.toMatch(/(?<!\\\\)\$(?:currentUser|app|query|record|t)[.:]/)
          } finally {
            await site.cleanup()
          }
        })

        await test.step('CLI-IMPORT-PAGES-002: a Retool app becomes a new page with fresh keys', async () => {
          const retool = await workspace()
          try {
            const zip = await writeRetoolToolscriptZip(retool.dir)
            const run = await expectPagesReport(retool, [
              zip,
              '--from',
              'retool-classic',
              '--write',
            ])
            expect(run.pages.created).toHaveLength(1)
            expect(run.pages.created[0]?.file).toBe('src/customers.rsx')
            const page = pageNamed(await readConfig(retool.configPath), 'customers')
            expect(page.components[0]?.type).toBe('container')
            const keys = nodesOf(page).map((node) => node.key)
            expect(new Set(keys).size).toBe(keys.length)
          } finally {
            await retool.cleanup()
          }
        })

        await test.step('CLI-IMPORT-PAGES-005: a foreign binding is listed verbatim, never translated', async () => {
          const retool = await workspace()
          try {
            const zip = await writeRetoolToolscriptZip(retool.dir)
            const run = await expectPagesReport(retool, [
              zip,
              '--from',
              'retool-classic',
              '--write',
            ])
            const table = run.pages.unbound.find((entry) => entry.component === 'Table')
            expect(table?.expression).toBe(RETOOL_BINDINGS.table)
            const page = pageNamed(await readConfig(retool.configPath), table?.page ?? '')
            expect(nodesOf(page).find((node) => node.type === 'table')?.dataSource).toBeUndefined()
            expect(await readConfigText(retool.configPath)).not.toContain('{{')
          } finally {
            await retool.cleanup()
          }
        })

        await test.step('CLI-IMPORT-PAGES-006: a component the table does not hold is reported, nothing drawn', async () => {
          const retool = await workspace()
          try {
            const zip = await writeRetoolToolscriptZip(retool.dir)
            const run = await expectPagesReport(retool, [
              zip,
              '--from',
              'retool-classic',
              '--write',
            ])
            expect(run.pages.unmapped).toContainEqual(
              expect.objectContaining({ component: 'Chart', reason: 'not-in-table' })
            )
            expect(run.pages.unmapped).toContainEqual(
              expect.objectContaining({
                component: 'KeyValue',
                reason: 'required-value-missing',
                missing: 'items',
              })
            )
            const page = pageNamed(
              await readConfig(retool.configPath),
              run.pages.created[0]?.name ?? ''
            )
            expect(nodesOf(page).map((node) => node.type)).not.toContain('chart')
            const site = await expectPagesReport(retool, [await writeWebflowSiteExport(retool.dir)])
            expect(site.pages.unmapped).toContainEqual(
              expect.objectContaining({
                page: 'home',
                component: 'HtmlEmbed',
                reason: 'not-in-table',
              })
            )
          } finally {
            await retool.cleanup()
          }
        })

        /** The real ToolScript export, written into a fresh workspace. */
        const writeRealRetoolApp = async (real: Awaited<ReturnType<typeof workspace>>) => {
          const zip = await zipPinnedSample(
            PINNED_SAMPLES.retoolToolscript,
            real.dir,
            'inventory.toolscript.zip'
          )
          const run = await expectPagesReport(real, [zip, '--from', 'retool-classic', '--write'])
          return { pages: run.pages, config: await readConfig(real.configPath) }
        }

        await test.step('CLI-IMPORT-PAGES-023: each screen of the real ToolScript app becomes a page', async () => {
          const real = await workspace()
          try {
            const { pages, config } = await writeRealRetoolApp(real)
            expect(pages.created.map(({ name, path, file }) => ({ name, path, file }))).toEqual(
              RETOOL_SAMPLE.pages
            )
            expect(nodesOf(pageNamed(config, 'inventory')).map((node) => node.type)).toContain(
              'tabs'
            )
            const reported = pages.unmapped.map((entry) => entry.component)
            expect(reported.filter((component) => component === 'Chart')).toHaveLength(2)
            expect(reported).toContain('Navigation')
          } finally {
            await real.cleanup()
          }
        })

        await test.step('CLI-IMPORT-PAGES-024: the real app’s expressions are listed verbatim, none written', async () => {
          const real = await workspace()
          try {
            const { pages } = await writeRealRetoolApp(real)
            expect(pages.unbound).toContainEqual(
              expect.objectContaining({
                page: 'inventory',
                component: 'Table',
                expression: RETOOL_SAMPLE.bindings.table,
              })
            )
            for (const entry of pages.unbound) expect(entry.expression).not.toContain('showStepper')
            expect(await readConfigText(real.configPath)).not.toContain('{{')
          } finally {
            await real.cleanup()
          }
        })

        await test.step('CLI-IMPORT-PAGES-025: the form follows its grid rows, Submit aligned to the end', async () => {
          const real = await workspace()
          try {
            const { config } = await writeRealRetoolApp(real)
            const add = pageNamed(config, 'add-inventory')
            const fieldTypes = new Set<string>(RETOOL_SAMPLE.formFields)
            expect(
              nodesOf(add)
                .filter((node) => fieldTypes.has(node.type))
                .map((node) => node.type)
            ).toEqual([...RETOOL_SAMPLE.formFields])
            const row = nodesOf(add).find((node) =>
              node.children?.some((child) => child.content === 'Submit')
            )
            expect(row?.props?.className?.split(' ')).toContain('justify-end')
          } finally {
            await real.cleanup()
          }
        })

        await test.step('CLI-IMPORT-PAGES-029: a Retool app’s token-like literal text is written escaped and reported, apart from its expressions', async () => {
          const retool = await workspace()
          try {
            const zip = await writeRetoolTokenTextZip(retool.dir)

            const { pages } = await expectPagesReport(retool, [
              zip,
              '--from',
              'retool-classic',
              '--write',
            ])

            const tokens = (pages.literalTokens ?? []).map((entry) => entry.token)
            for (const token of [...TOKEN_TEXT.tokens, '$t:save']) expect(tokens).toContain(token)

            expect(pages.unbound).toContainEqual(
              expect.objectContaining({ component: 'Table', expression: '{{ getOrders.data }}' })
            )
            expect(tokens.some((token) => token.includes('getOrders'))).toBe(false)

            expect(
              JSON.stringify(pageNamed(await readConfig(retool.configPath), 'welcome'))
            ).not.toMatch(/(?<!\\\\)\$(?:currentUser|app|query|record|t)[.:]/)
          } finally {
            await retool.cleanup()
          }
        })

        await test.step('CLI-IMPORT-PAGES-015: a Notion export previews twice the same, writing nothing', async () => {
          const notion = await workspace()
          try {
            const zip = await zipPinnedSample(
              PINNED_SAMPLES.notionHtml,
              notion.dir,
              NOTION_HTML_ZIP
            )
            const before = await listTree(notion.dir)
            const implicit = await expectPagesReport(notion, [zip])
            const explicit = await expectPagesReport(notion, [zip, '--dry-run'])
            expect(implicit.pages.created.map((page) => page.path)).toEqual(
              NOTION_HTML_PAGES.map((page) => page.path)
            )
            expect(JSON.stringify(explicit.pages)).toBe(JSON.stringify(implicit.pages))
            expect(await listTree(notion.dir)).toEqual(before)
          } finally {
            await notion.cleanup()
          }
        })

        await test.step('CLI-IMPORT-PAGES-003: a Notion workspace page and its sub-pages become linked pages', async () => {
          const notion = await workspace()
          try {
            const zip = await zipPinnedSample(
              PINNED_SAMPLES.notionHtml,
              notion.dir,
              NOTION_HTML_ZIP
            )
            const run = await expectPagesReport(notion, [zip, '--write'])
            expect(run.pages.created.map(({ name, path }) => ({ name, path }))).toEqual(
              NOTION_HTML_PAGES
            )
            const links = nodesOf(
              pageNamed(await readConfig(notion.configPath), 'library-handbook')
            ).filter((node) => node.type === 'link')
            expect(links.map((node) => node.props?.href)).toEqual([
              '/library-handbook/care-guide',
              '/library-handbook/lending-rules',
              '/library-handbook/boat-photos',
            ])
          } finally {
            await notion.cleanup()
          }
        })

        await test.step('CLI-IMPORT-PAGES-026: a Markdown & CSV export names its databases and views', async () => {
          const notion = await workspace()
          try {
            const zip = await zipPinnedSample(
              NOTION_MARKDOWN_SAMPLE,
              notion.dir,
              NOTION_MARKDOWN_ZIP
            )
            const run = await expectPagesReport(notion, [zip, '--write'])
            expect(run.pages.created).toHaveLength(6)
            expect(run.pages.leftBehind.at(-1)?.what).toBe('Database: Dock Checks, 4 row pages')
          } finally {
            await notion.cleanup()
          }
        })

        await test.step('CLI-IMPORT-PAGES-008: a Notion migration creates no template', async () => {
          const notion = await workspace()
          try {
            const run = await expectPagesReport(notion, [
              await writeNotionExport(notion.dir),
              '--write',
            ])
            expect(run.pages.templates.created).toBe(false)
            expect((await readConfig(notion.configPath)).components).toBeUndefined()
          } finally {
            await notion.cleanup()
          }
        })

        await test.step('CLI-IMPORT-PAGES-027: foreign text that reads like a page token prints as written in a served Notion page, and is reported', async () => {
          const notion = await workspace()
          try {
            const zip = await writeNotionTokenTextExport(notion.dir)

            const { pages } = await expectPagesReport(notion, [zip, '--write'])

            const reported = (pages.literalTokens ?? []).filter(
              (entry) => entry.page === 'library-handbook'
            )
            expect(reported.map((entry) => entry.token).toSorted()).toEqual(
              [...TOKEN_TEXT.tokens].toSorted()
            )
            expect(new Set(reported.map((entry) => entry.node)).size).toBe(1)

            expect(reported.map((entry) => entry.token)).not.toContain('$5')

            const server = await startCliWithConfigFile(notion.configPath, { port: 0 })
            try {
              const html = await (
                await fetch(`${server.url}/library-handbook?q=injected-by-url`)
              ).text()

              expect(html).toContain(TOKEN_TEXT.sentence)

              expect(html).not.toContain('injected-by-url')
              expect(html).not.toContain('Welcome harbour-studio')
            } finally {
              await server.cleanup()
            }
          } finally {
            await notion.cleanup()
          }
        })

        await test.step('CLI-IMPORT-PAGES-004: a page the config already holds is refused, the config untouched', async () => {
          const notion = await workspace(CONFIG_WITH_ONBOARDING)
          try {
            const zip = await writeNotionExport(notion.dir)
            const before = await readFile(notion.configPath, 'utf-8')
            const { pages } = await expectPagesReport(notion, [zip])
            expect(pages.refused).toEqual([
              expect.objectContaining({ page: 'onboarding', reason: 'page-name-collision' }),
            ])
            const written = await runImport(notion, [zip, '--write'])
            expect(written.exitCode).toBe(1)
            expect(await readFile(notion.configPath, 'utf-8')).toBe(before)
          } finally {
            await notion.cleanup()
          }
        })

        await test.step('CLI-IMPORT-PAGES-014: a config that fails the whole-app decode gets nothing written', async () => {
          const invalid = `${BASE_CONFIG}pages:
  - name: dock-status
    path: /dock-status
    components:
      - type: tide-board
`
          const notion = await workspace(invalid)
          try {
            const zip = await writeNotionExport(notion.dir)
            const before = await listTree(notion.dir)
            const result = await runImport(notion, [zip, '--write'])
            expect(result.exitCode).toBe(1)
            expect(result.stderr).toContain('tide-board')
            expect(await listTree(notion.dir)).toEqual(before)
          } finally {
            await notion.cleanup()
          }
        })

        await test.step('CLI-IMPORT-PAGES-030: a Webflow page’s images are read from its place in the export', async () => {
          const journal = await workspace()
          try {
            const { pages } = await expectPagesReport(journal, [
              await writeWebflowJournalExport(journal.dir),
              '--write',
            ])
            const images = nodesOf(
              pageNamed(await readConfig(journal.configPath), 'journal-winter-refit')
            ).filter((node) => node.type === 'image')
            expect(images.map((node) => node.props?.src)).toEqual([
              `/${WEBFLOW_JOURNAL_IMAGE.file}`,
              undefined,
              WEBFLOW_JOURNAL_REMOTE_IMAGE,
              undefined,
            ])
            expect(pages.leftBehind.map((item) => item.what)).toContain(
              `Image outside the export: ${WEBFLOW_JOURNAL_OUTSIDE_IMAGE}`
            )
          } finally {
            await journal.cleanup()
          }
        })
      } finally {
        await ws.cleanup()
      }
    }
  )
})
