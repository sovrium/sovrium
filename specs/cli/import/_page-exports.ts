/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { expect } from '@playwright/test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  migratedPagesReportSchema,
  type MigratedPagesReport,
} from '@/domain/models/app/design/adapters/pages/migrate/migrated-pages-report'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { buildZip } from '@/specs/fixtures/documents'
import { readConfigText } from '@/specs/helpers/app-layout'

/**
 * The page exports `specs/cli/import/pages.spec.ts` imports, and the workspace
 * each scenario imports them into.
 *
 * ─── REAL SAMPLES FIRST, HAND-MADE WHERE NONE CARRIES THE CASE ────────────
 *
 * Licensed exports, and samples written here in a tool's shape, are pinned unpacked under
 * `scripts/baselines/design-system-adapters/<tool>/<version>/export-sample/`
 * (their facts in the `facts.md` beside them). {@link zipPinnedSample} packs one
 * into the ZIP the tool would have handed the operator, deterministically, so
 * a scenario reads exactly the pinned bytes.
 *
 * The hand-made builders below cover what no pinned sample carries: a Webflow
 * form (no pinned site export holds one), a page whose name the config already
 * holds, a Retool key-value list fed by a binding, a pre-ToolScript export.
 * Each follows the grammar the real samples show and adds nothing they
 * contradict.
 */

/** Where the pinned page facts live. */
export const PAGE_FACTS = resolve('scripts', 'baselines', 'design-system-adapters')

/** The pinned samples, unpacked, one folder per export. The Webflow and Notion ones are written here. */
export const PINNED_SAMPLES = {
  /** A site in the shape of a Webflow code export: `index.html` plus `css/` and `js/`. */
  webflowSite: join(PAGE_FACTS, 'webflow', '2.2.2', 'export-sample', 'site-export'),
  /** A Webflow-shaped site stylesheet whose `:root` declares its Variables. */
  webflowVariables: join(
    PAGE_FACTS,
    'webflow',
    '2.2.2',
    'export-sample',
    'variables-css',
    'css',
    'boat-library.webflow.css'
  ),
  /** A Webflow-shaped CMS Collection CSV. */
  webflowCms: join(
    PAGE_FACTS,
    'webflow',
    '2.2.2',
    'export-sample',
    'cms-csv',
    'Example Boat Library - FAQs.csv'
  ),
  /** A Retool classic ToolScript ZIP's members (MIT): two screens and a shared header. */
  retoolToolscript: join(PAGE_FACTS, 'retool', 'classic-2026-10-19', 'export-sample', 'toolscript'),
  /** A Retool classic JSON app export (Apache-2.0), its `appState` Transit-encoded. */
  retoolJson: join(
    PAGE_FACTS,
    'retool',
    'classic-2026-10-19',
    'export-sample',
    'json',
    'Create Page.json'
  ),
  /** A workspace in the shape of a Notion HTML export: one `Export-<uuid>/` root folder. */
  notionHtml: join(PAGE_FACTS, 'notion', '2026-10-19', 'export-sample', 'html'),
} as const

/** A pinned licence file, which the pinning added and no export holds. */
const PINNED_LICENCE = /(?:^|\/)LICEN[CS]E[^/]*\.txt$/

/** Every file under a folder, relative with `/` separators, sorted. */
async function filesUnder(folder: string): Promise<readonly string[]> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true })
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(folder, join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
    .filter((path) => !PINNED_LICENCE.test(path))
    .toSorted()
}

/**
 * Pack a pinned sample folder into `dir/<name>` as the ZIP the tool exports:
 * every file byte for byte, dotfiles included, the pinned licence left out,
 * in sorted order with fixed timestamps, so the same folder is always the same
 * archive.
 */
export async function zipPinnedSample(
  folder: string,
  dir: string,
  name: string,
  edit: (member: string, bytes: Uint8Array) => Uint8Array = (_member, bytes) => bytes
): Promise<string> {
  const members = await filesUnder(folder)
  const path = join(dir, name)
  const entries = await Promise.all(
    members.map(
      async (member) =>
        [member, edit(member, new Uint8Array(await readFile(join(folder, member))))] as const
    )
  )
  await writeFile(path, buildZip(Object.fromEntries(entries)))
  return path
}

/** The pinned ToolScript sample's two screens, as the migration names and places them. */
export const RETOOL_SAMPLE = {
  pages: [
    { name: 'inventory', path: '/inventory', file: 'src/inventory.rsx' },
    { name: 'add-inventory', path: '/add-inventory', file: 'src/addInventory.rsx' },
  ],
  bindings: {
    table: '{{ getInventoryPaginated.data }}',
    locations: '{{ getLocations.data }}',
    chart: '{{ getInventory.data }}',
  },
  /** The add-inventory form's fields in row order (`.positions`), as kit types. */
  formFields: ['textarea', 'textarea', 'number-input', 'number-input', 'select', 'input'],
} as const

/** The spacing scale every workspace declares, the round-trip specs' own. */
export const SPACING = { '3': '0.75rem', '4': '1rem', '6': '1.5rem', '8': '2rem', '12': '3rem' }

/** A harbour's app config before any migration: a name and a spacing scale, no page. */
export const BASE_CONFIG = `name: harbour-studio
design:
  spacing:
${Object.entries(SPACING)
  .map(([step, value]) => `    '${step}': ${value}`)
  .join('\n')}
`

/**
 * A config whose spacing scale is the common steps of a quarter-rem ladder, for
 * the pinned Webflow sample: its gaps of 2, 4, 8, 10, 12, 16, 24, 28, 32, 40, 56,
 * 64, 72 and 100 px sit on a step, and 30 px and 98 px sit on none.
 */
export const REAL_SCALE_CONFIG = `name: lending-desk
design:
  spacing:
${Object.entries({
  '0-5': '0.125rem',
  '1': '0.25rem',
  '2': '0.5rem',
  '2-5': '0.625rem',
  '3': '0.75rem',
  '4': '1rem',
  '6': '1.5rem',
  '7': '1.75rem',
  '8': '2rem',
  '10': '2.5rem',
  '14': '3.5rem',
  '16': '4rem',
  '18': '4.5rem',
  '25': '6.25rem',
})
  .map(([step, value]) => `    '${step}': ${value}`)
  .join('\n')}
`

/** The base config plus a hand-written Onboarding page, for the Notion collision scenario. */
export const CONFIG_WITH_ONBOARDING = `${BASE_CONFIG}pages:
  - name: onboarding
    path: /onboarding
    components:
      - type: text
        element: h1
        content: Onboarding, written by hand
`

export interface Workspace {
  readonly dir: string
  readonly configPath: string
  readonly cleanup: () => Promise<void>
}

/** A fresh project folder holding `app.yaml` and nothing else. */
export async function workspace(config = BASE_CONFIG): Promise<Workspace> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-import-pages-'))
  const configPath = join(dir, 'app.yaml')
  await writeFile(configPath, config, 'utf-8')
  return { dir, configPath, cleanup: () => rm(dir, { recursive: true, force: true }) }
}

/** `sovrium import <args> --config <app.yaml>`, run in the workspace. */
export function runImport(ws: Workspace, args: readonly string[]) {
  return captureCliCommand('import', [...args, '--config', ws.configPath], { cwd: ws.dir })
}

/** The report `sovrium import --json` prints, with its pages section decoded. */
export interface PagesRun {
  readonly report: {
    readonly source: { readonly tool: string }
    readonly written?: { readonly config?: string }
    readonly pages: unknown
  }
  readonly pages: MigratedPagesReport
}

/** Run an import with `--json`, expect success, and decode its `pages` section. */
export async function expectPagesReport(ws: Workspace, args: readonly string[]): Promise<PagesRun> {
  const result = await runImport(ws, [...args, '--json'])
  expect(result.exitCode, result.stderr).toBe(0)
  const report = JSON.parse(result.stdout) as PagesRun['report']
  return { report, pages: decodeOrThrow(migratedPagesReportSchema)(report.pages) }
}

/** Every file under a folder, relative and sorted: the proof nothing was written. */
export async function listTree(dir: string): Promise<readonly string[]> {
  return (await readdir(dir, { recursive: true })).map(String).toSorted()
}

/** One node of a written page, as YAML gives it back. */
export interface WrittenNode {
  readonly type: string
  readonly key?: string
  readonly element?: string
  readonly content?: string
  readonly formRef?: string
  readonly dataSource?: unknown
  readonly props?: {
    readonly className?: string
    readonly href?: string
    readonly src?: string
    readonly alt?: string
  }
  readonly children?: readonly WrittenNode[]
}

export interface WrittenPage {
  readonly name: string
  readonly path: string
  readonly components: readonly WrittenNode[]
}

export interface WrittenConfig {
  readonly design?: unknown
  readonly pages?: readonly WrittenPage[]
  readonly forms?: readonly {
    readonly name: string
    readonly fields?: readonly { readonly column?: string; readonly name?: string }[]
  }[]
  readonly components?: readonly unknown[]
}

export async function readConfig(configPath: string): Promise<WrittenConfig> {
  return Bun.YAML.parse(await readConfigText(configPath)) as WrittenConfig
}

/** A written page by name, or a failing assertion naming the pages there are. */
export function pageNamed(config: WrittenConfig, name: string): WrittenPage {
  const page = config.pages?.find((entry) => entry.name === name)
  expect(page, `pages: ${(config.pages ?? []).map((entry) => entry.name).join(', ')}`).toBeDefined()
  return page as WrittenPage
}

/** Every node of a page, depth first. */
export function nodesOf(page: WrittenPage): readonly WrittenNode[] {
  const walk = (nodes: readonly WrittenNode[]): readonly WrittenNode[] =>
    nodes.flatMap((node) => [node, ...walk(node.children ?? [])])
  return walk(page.components)
}

/** The deepest nesting of a page, its top-level nodes counting 1. */
export function depthOf(nodes: readonly WrittenNode[]): number {
  return nodes.reduce((deepest, node) => Math.max(deepest, 1 + depthOf(node.children ?? [])), 0)
}

// ─── Webflow: a site-export ZIP ───────────────────────────────────────────────

/** The site stylesheet's name: Webflow writes `<site>.webflow.css` beside its own two. */
export const WEBFLOW_SITE_STYLESHEET = 'css/harbour-studio.webflow.css'

/**
 * The site stylesheet: the variables on `:root` in Webflow's two spellings
 * (fact c5), and the classes the pages use. `.services` sits on the spacing
 * scale (2rem is `8`); `.cta-row` does not (13px is no step).
 */
export const WEBFLOW_SITE_CSS = `:root{--colors--background:var(--_color---neutral--white);--colors--text:var(--_color---neutral--ink);--_color---neutral--white:#ffffff;--_color---neutral--ink:#0b1f2a}
.hero{padding:3rem}
.services{display:grid;grid-template-columns:repeat(3,1fr);gap:2rem}
.service-card{display:flex;flex-direction:column;gap:1rem}
.cta-row{display:flex;gap:13px;align-items:center}
`

const webflowDocument = (title: string, body: string, root = ''): string =>
  `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${title}</title>` +
  `<link href="${root}css/normalize.css" rel="stylesheet" type="text/css">` +
  `<link href="${root}css/webflow.css" rel="stylesheet" type="text/css">` +
  `<link href="${root}${WEBFLOW_SITE_STYLESHEET}" rel="stylesheet" type="text/css">` +
  `</head><body>${body}<script src="${root}js/webflow.js" type="text/javascript"></script></body></html>`

/** The home page: a hero, a three-card services grid, a call-to-action row and an embed. */
const WEBFLOW_HOME = webflowDocument(
  'Harbour Studio',
  '<section class="hero"><div class="w-container"><h1>Harbour Studio</h1>' +
    '<p>Moorings, repairs and winter storage on the south quay.</p>' +
    '<a href="contact.html" class="w-button">Book a mooring</a></div></section>' +
    '<div class="services w-layout-grid">' +
    '<div class="service-card"><h3>Moorings</h3><p>Pontoon berths from 6 to 14 metres.</p></div>' +
    '<div class="service-card"><h3>Repairs</h3><p>Engines, rigging and hull work in our own yard.</p></div>' +
    '<div class="service-card"><h3>Winter storage</h3><p>Covered hard-standing from November to March.</p></div>' +
    '</div>' +
    '<div class="cta-row"><a href="about.html" class="w-button">Our story</a>' +
    '<a href="contact.html">Talk to the harbour office</a></div>' +
    '<div class="w-embed"><script>window.harbourTide = "high water 14:02"</script></div>'
)

/** The about page: a heading, a rich-text block and an image. */
const WEBFLOW_ABOUT = webflowDocument(
  'About — Harbour Studio',
  '<section><div class="w-container"><h1>Since 1987</h1>' +
    '<div class="w-richtext"><h2>A family yard</h2>' +
    '<p>Three generations have run the south quay, one tide at a time.</p>' +
    '<blockquote>Every boat leaves in better shape than it arrived.</blockquote></div>' +
    '<img src="images/south-quay.jpg" alt="The south quay at low tide"></div></section>'
)

/** The contact page: one form, its success and failure messages (`w-form-done`, `w-form-fail`). */
const WEBFLOW_CONTACT = webflowDocument(
  'Contact — Harbour Studio',
  '<section><div class="w-container"><h1>Book a mooring</h1>' +
    '<div class="w-form"><form id="email-form" name="email-form" data-name="Mooring request" method="get">' +
    '<label for="name">Name</label><input class="w-input" maxlength="256" name="name" id="name" type="text" required="">' +
    '<label for="email">Email</label><input class="w-input" maxlength="256" name="email" id="email" type="email" required="">' +
    '<label for="berth-size">Boat length</label><select id="berth-size" name="berth-size" class="w-select">' +
    '<option value="under-8">Under 8 metres</option><option value="over-8">8 metres and over</option></select>' +
    '<label for="message">Anything we should know?</label><textarea id="message" name="message" maxlength="5000" class="w-input"></textarea>' +
    '<input type="submit" value="Send request" class="w-button"></form>' +
    '<div class="w-form-done"><div>Thank you. The harbour office will call you within a working day.</div></div>' +
    '<div class="w-form-fail"><div>Something went wrong. Please call the harbour office.</div></div>' +
    '</div></div></section>'
)

/** The site export's member names, page by page. */
export const WEBFLOW_PAGES = { home: 'index.html', about: 'about.html', contact: 'contact.html' }

/** Write the hand-made Webflow site export into `dir` and return its path. */
export async function writeWebflowSiteExport(dir: string): Promise<string> {
  const path = join(dir, 'harbour-studio.webflow.zip')
  await writeFile(
    path,
    buildZip({
      [WEBFLOW_PAGES.home]: WEBFLOW_HOME,
      [WEBFLOW_PAGES.about]: WEBFLOW_ABOUT,
      [WEBFLOW_PAGES.contact]: WEBFLOW_CONTACT,
      'css/normalize.css': 'html{line-height:1.15}\n',
      'css/webflow.css': '.w-container{margin-left:auto;margin-right:auto;max-width:940px}\n',
      [WEBFLOW_SITE_STYLESHEET]: WEBFLOW_SITE_CSS,
      'js/webflow.js': '/* Webflow runtime */\n',
      'images/south-quay.jpg': new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
    })
  )
  return path
}

/** The image a journal page writes from inside the export, and the export path it names. */
export const WEBFLOW_JOURNAL_IMAGE = {
  written: '../images/hull-survey.jpg',
  file: 'images/hull-survey.jpg',
}

/** The image a journal page writes from a URL, which the migration keeps as written. */
export const WEBFLOW_JOURNAL_REMOTE_IMAGE = 'https://cdn.harbour-studio.example/quay-at-dawn.jpg'

/** The image path a journal page writes that climbs out of the export. */
export const WEBFLOW_JOURNAL_OUTSIDE_IMAGE = '../../shared/burgee.png'

/**
 * A Webflow site export whose journal entry sits in a folder (`journal/`), the
 * way Webflow writes a page under a folder, and draws four images: one from
 * the export's `images/` folder written relative to the page, one whose path
 * climbs out of the export, one served from a URL and one written into the
 * page as a `data:` URL.
 */
export async function writeWebflowJournalExport(dir: string): Promise<string> {
  const path = join(dir, 'harbour-journal.webflow.zip')
  const entry = webflowDocument(
    'Winter refit — Harbour Studio',
    '<section><div class="w-container"><h1>Winter refit</h1>' +
      '<p>Every hull comes out of the water in November.</p>' +
      `<img src="${WEBFLOW_JOURNAL_IMAGE.written}" alt="A hull survey on the hard">` +
      `<img src="${WEBFLOW_JOURNAL_OUTSIDE_IMAGE}" alt="The club burgee">` +
      `<img src="${WEBFLOW_JOURNAL_REMOTE_IMAGE}" alt="The quay at dawn">` +
      '<img src="data:image/png;base64,iVBORw0KGgo=" alt="A tide mark">' +
      '</div></section>',
    '../'
  )
  await writeFile(
    path,
    buildZip({
      'index.html': webflowDocument(
        'Harbour Studio',
        '<section><div class="w-container"><h1>Harbour Studio</h1>' +
          '<p>Notes from the south quay.</p></div></section>'
      ),
      'journal/winter-refit.html': entry,
      'css/normalize.css': 'html{line-height:1.15}\n',
      'css/webflow.css': '.w-container{margin-left:auto;margin-right:auto;max-width:940px}\n',
      [WEBFLOW_SITE_STYLESHEET]: WEBFLOW_SITE_CSS,
      'js/webflow.js': '/* Webflow runtime */\n',
      [WEBFLOW_JOURNAL_IMAGE.file]: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
    })
  )
  return path
}

// ─── Retool classic: a ToolScript ZIP ─────────────────────────────────────────

/** The two bindings the Retool fixture carries, quoted verbatim by the report. */
export const RETOOL_BINDINGS = {
  table: '{{ getCustomers.data }}',
  summary: '{{ customersTable.selectedRow }}',
  chart: '{{ getRevenue.data }}',
} as const

/** `main.rsx`, in the shape the pinned export writes: an `App` including one screen file. */
const RETOOL_MAIN = `<App>
  <Include src="./src/customers.rsx" />
</App>
`

/**
 * The customers screen file: one screen whose main frame holds a customers panel: a
 * title in its header, and in its view a table, a refresh button, a key-value
 * summary of the selected row and a revenue chart.
 */
const RETOOL_SCREEN = `<Screen id="customers" title="Customers" urlSlug="" uuid="5b1d0c2e-7a3f-4e61-9c08-2f4d6b8e1a73">
  <Frame id="$main" padding="8px 12px" type="main">
    <Container id="customersPanel" padding="12px" showHeader={true}>
      <Header>
        <Text id="panelTitle" value="Customers" verticalAlign="center" />
      </Header>
      <View id="b1c2d" viewKey="View 1">
        <Table id="customersTable" data="${RETOOL_BINDINGS.table}" />
        <Button id="refreshButton" text="Refresh list" />
        <KeyValue id="customerSummary" data="${RETOOL_BINDINGS.summary}" />
        <Chart id="revenueChart" datasource="${RETOOL_BINDINGS.chart}" />
      </View>
    </Container>
  </Frame>
</Screen>
`

/** `metadata.json`: the pinned export's own fields (fact b2b), its root screen this app's. */
async function retoolMetadata(): Promise<string> {
  const pinned = (await Bun.file(
    join(PINNED_SAMPLES.retoolToolscript, 'metadata.json')
  ).json()) as {
    readonly appTemplate: Record<string, unknown>
  }
  const appTemplate = {
    ...pinned.appTemplate,
    rootScreen: 'customers',
    pageCodeFolders: { object: { customers: { array: [] } } },
  }
  return `${JSON.stringify({ ...pinned, appTemplate }, null, 2)}\n`
}

/** Write the hand-made ToolScript ZIP into `dir` and return its path. */
export async function writeRetoolToolscriptZip(dir: string): Promise<string> {
  const path = join(dir, 'customers-admin.toolscript.zip')
  await writeFile(
    path,
    buildZip({
      'main.rsx': RETOOL_MAIN,
      'src/customers.rsx': RETOOL_SCREEN,
      'metadata.json': await retoolMetadata(),
    })
  )
  return path
}

/**
 * A ZIP from before ToolScript: Retool serialised classic apps as YAML until
 * the Q2 2025 stable release (fact b7), so an export holding YAML and no
 * `main.rsx` is from a version the page import does not read.
 */
export async function writeRetoolYamlExport(dir: string): Promise<string> {
  const path = join(dir, 'customers-admin.yaml.zip')
  await writeFile(
    path,
    buildZip({
      'customers-admin.yml': 'version: 2.0.0\napp:\n  components:\n    - type: Table\n',
    })
  )
  return path
}

/**
 * The single-file JSON export (fact a1). Its structure is undocumented (a3),
 * so the import does not read it; the body here only has to be JSON.
 */
export async function writeRetoolJsonExport(dir: string): Promise<string> {
  const path = join(dir, 'customers-admin.json')
  await writeFile(path, JSON.stringify({ page: { data: { appState: '…' } } }), 'utf-8')
  return path
}

// ─── Notion: a workspace export ZIP (HTML) ────────────────────────────────────

/** Notion names an exported page `<Title> <32 hex>` (fact a7, VERIFIED on the pinned samples). */
export const NOTION_IDS = {
  handbook: '3f2a9c1e7b4d4e0a9f61c2b8d5e7a013',
  onboarding: '8b1e4d2f6a9c4b3e8d7f1a2c3e4b5d60',
} as const

const NOTION_HANDBOOK = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Team Handbook</title></head><body>
<article><h1>Team Handbook</h1>
<p>How the harbour office works, from the first tide to the last.</p>
<h2>Before day one</h2>
<details><summary>What to bring</summary><p>Boots, a waterproof and your skipper's licence.</p></details>
<aside>Quiet hours on the pontoons run from 22:00 to 07:00.</aside>
<hr>
<pre><code>VHF channel 12 — harbour office</code></pre>
<ul><li>Check the tide board</li><li>Sign the visitors' book</li></ul>
<p><a href="Team%20Handbook%20${NOTION_IDS.handbook}/Onboarding%20${NOTION_IDS.onboarding}.html">Onboarding</a></p>
</article></body></html>
`

const NOTION_ONBOARDING = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Onboarding</title></head><body>
<article><h1>Onboarding</h1><p>Your first week, shift by shift.</p></article></body></html>
`

/** Write the hand-made Notion export into `dir` and return its path. */
export async function writeNotionExport(dir: string): Promise<string> {
  const path = join(dir, 'notion-export.zip')
  await writeFile(
    path,
    buildZip({
      [`Team Handbook ${NOTION_IDS.handbook}.html`]: NOTION_HANDBOOK,
      [`Team Handbook ${NOTION_IDS.handbook}/Onboarding ${NOTION_IDS.onboarding}.html`]:
        NOTION_ONBOARDING,
    })
  )
  return path
}

// ─── Foreign text that reads like a page token ────────────────────────────────

/**
 * A sentence an author of another tool could well write, holding a run that
 * reads like every kind of Sovrium page token: a user, the app, a query
 * parameter, a record field, a translation key. A migrated page prints it, it
 * never resolves it. `5$` and `$5` read like nothing and are not reported.
 */
export const TOKEN_TEXT = {
  sentence:
    'Welcome $currentUser.email to $app.name: search $query.q, read $record.title, say $t:greeting, pay 5$ or $5.',
  tokens: ['$currentUser.email', '$app.name', '$query.q', '$record.title', '$t:greeting'],
} as const

/** The page of the Notion HTML sample that receives {@link TOKEN_TEXT}. */
const NOTION_WORKSPACE_PAGE = /Library-Handbook [0-9a-f]{32}\.html$/

/**
 * The Notion HTML sample with one paragraph of {@link TOKEN_TEXT} added at
 * the top of its workspace page, in the markup the sample's own paragraphs use.
 */
export async function writeNotionTokenTextExport(dir: string): Promise<string> {
  return zipPinnedSample(
    PINNED_SAMPLES.notionHtml,
    dir,
    'notion-token-text.zip',
    (member, bytes) => {
      if (!NOTION_WORKSPACE_PAGE.test(member)) return bytes
      const html = new TextDecoder().decode(bytes)
      const paragraph = `<p id="b0a70000-0000-4000-8000-0000000000aa" class="">${TOKEN_TEXT.sentence}</p>`
      return new TextEncoder().encode(
        html.replace('<div class="page-body">', `<div class="page-body">${paragraph}`)
      )
    }
  )
}

/** A one-page Webflow site export whose heading, paragraph and image text read like tokens. */
export async function writeWebflowTokenTextExport(dir: string): Promise<string> {
  const path = join(dir, 'token-text.webflow.zip')
  const body =
    '<section><div class="w-container"><h1>$t:hero.title</h1>' +
    `<p>${TOKEN_TEXT.sentence}</p>` +
    '<img src="images/quay.jpg" alt="$app.name at low tide"></div></section>'
  await writeFile(
    path,
    buildZip({
      'index.html':
        '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Harbour Studio</title>' +
        `<link href="${WEBFLOW_SITE_STYLESHEET}" rel="stylesheet" type="text/css"></head><body>${body}</body></html>`,
      'css/normalize.css': 'html{line-height:1.15}\n',
      'css/webflow.css': '.w-container{margin-left:auto;margin-right:auto;max-width:940px}\n',
      [WEBFLOW_SITE_STYLESHEET]: '.w-container{padding:1rem}\n',
      'images/quay.jpg': new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
    })
  )
  return path
}

/**
 * A ToolScript ZIP in the pinned grammar whose literal text reads like tokens:
 * a Text value, a Button label, and, beside them, a real Retool expression,
 * which stays a binding reported unbound rather than literal text.
 */
export async function writeRetoolTokenTextZip(dir: string): Promise<string> {
  const path = join(dir, 'token-text.toolscript.zip')
  const screen = `<Screen id="welcome" title="Welcome" urlSlug="" uuid="7c2e9b14-3d5a-4f80-9a61-0b4c8e2d5f17">
  <Frame id="$main" padding="8px 12px" type="main">
    <Text id="welcomeText" value="${TOKEN_TEXT.sentence}" />
    <Button id="saveButton" text="$t:save" />
    <Table id="ordersTable" data="{{ getOrders.data }}" />
  </Frame>
</Screen>
`
  await writeFile(
    path,
    buildZip({
      'main.rsx': '<App>\n  <Include src="./src/welcome.rsx" />\n</App>\n',
      'src/welcome.rsx': screen,
      'metadata.json': await retoolMetadata(),
    })
  )
  return path
}
