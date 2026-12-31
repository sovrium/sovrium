/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import {
  access,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { captureCliCommand, startCliWithConfigFile } from '@/specs/fixtures/cli'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for `sovrium bundle`
 *
 * Source: docs/user-stories/as-developer/cli/commands/bundle.md
 * User Story: US-CLI-COMMANDS-BUNDLE
 * Manifest schema: src/application/use-cases/server/bundle-manifest.ts
 *
 * The archive is the contract under test. A host deploys what it unpacks, so a
 * bundle must carry exactly the app — the config RESOLVED (every `$ref`
 * inlined, a TypeScript config evaluated) and VALIDATED into
 * `project/app.json`, the static `public/` tree and the `seed/` files — with
 * every entry checksummed in `manifest.json`, and nothing else: no `.env`, no
 * environment value substituted into the config, no TypeScript source.
 *
 * Every project is written under a fresh temp directory, and the archive is
 * read back with `Bun.Archive` (the same reader backup-restore.spec.ts uses).
 */

const ENGINE_VERSION = (
  JSON.parse(await readFile(join(process.cwd(), 'package.json'), 'utf8')) as { version: string }
).version

/** A secret sitting in the project's `.env`, which must never reach a bundle. */
const ENV_FILE_SECRET = 'atelier-billing-token-5c8e21a7'

const APP_YAML = [
  "name: '@atelier/crm'",
  'env:',
  '  - key: CRM_SYNC_TOKEN',
  'tables:',
  '  $ref: ./config/tables.yaml',
  'connections:',
  '  - name: billing',
  '    type: bearer',
  '    props:',
  '      token: $env.CRM_SYNC_TOKEN',
  '',
].join('\n')

const TABLES_YAML = [
  '- id: 1',
  '  name: clients',
  '  fields:',
  '    - id: 1',
  '      name: name',
  '      type: single-line-text',
  '    - id: 2',
  '      name: city',
  '      type: single-line-text',
  '',
].join('\n')

/** The resolved document `project/app.json` must hold: the `$ref` inlined, nothing added. */
const RESOLVED_CONFIG = {
  name: '@atelier/crm',
  env: [{ key: 'CRM_SYNC_TOKEN' }],
  tables: [
    {
      id: 1,
      name: 'clients',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        { id: 2, name: 'city', type: 'single-line-text' },
      ],
    },
  ],
  connections: [{ name: 'billing', type: 'bearer', props: { token: '$env.CRM_SYNC_TOKEN' } }],
}

const ROBOTS_TXT = 'User-agent: *\nAllow: /\n'
const SITE_CSS = 'body { font-family: system-ui, sans-serif; color: #1f2933; }\n'
const SEED_CLIENTS = [
  '- name: Boulangerie Marceau',
  '  city: Lyon',
  '- name: Garage Dubreuil',
  '  city: Nantes',
  '',
].join('\n')

/** One entry of `manifest.entries`. */
interface ManifestEntry {
  readonly path: string
  readonly sha256: string
  readonly size: number
}

/** The manifest shape `sovrium bundle` writes (bundle-manifest.ts). */
interface BundleManifest {
  readonly format: string
  readonly formatVersion: number
  readonly engine: { readonly minVersion: string }
  readonly app: { readonly name: string; readonly slug: string }
  readonly configHash: string
  readonly createdAt: string
  readonly entries: readonly ManifestEntry[]
}

interface Project {
  readonly scratch: string
  readonly projectDir: string
  readonly configPath: string
}

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const exists = async (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false
  )

/**
 * Write the Atelier CRM project: `app.yaml` with a `$ref` and an `$env`
 * reference, its `config/tables.yaml`, a `public/` tree, a `seed/` folder and a
 * `.env` holding the referenced secret.
 */
async function writeProject(): Promise<Project> {
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-bundle-'))
  const projectDir = join(scratch, 'atelier-crm')
  await mkdir(join(projectDir, 'config'), { recursive: true })
  await mkdir(join(projectDir, 'public', 'css'), { recursive: true })
  await mkdir(join(projectDir, 'seed'), { recursive: true })
  await writeFile(join(projectDir, 'app.yaml'), APP_YAML)
  await writeFile(join(projectDir, 'config', 'tables.yaml'), TABLES_YAML)
  await writeFile(join(projectDir, 'public', 'robots.txt'), ROBOTS_TXT)
  await writeFile(join(projectDir, 'public', 'css', 'site.css'), SITE_CSS)
  await writeFile(join(projectDir, 'seed', 'clients.yaml'), SEED_CLIENTS)
  await writeFile(join(projectDir, '.env'), `CRM_SYNC_TOKEN=${ENV_FILE_SECRET}\n`)
  return { scratch, projectDir, configPath: join(projectDir, 'app.yaml') }
}

/** Read every entry of a `.tar.gz` into memory. */
async function readArchive(archivePath: string): Promise<Map<string, Uint8Array>> {
  const archive = new Bun.Archive(await readFile(archivePath))
  const files = await archive.files()
  const entries = new Map<string, Uint8Array>()
  for (const [path, file] of files) {
    entries.set(path, new Uint8Array(await file.arrayBuffer()))
  }
  return entries
}

const manifestOf = (entries: Map<string, Uint8Array>): BundleManifest =>
  JSON.parse(new TextDecoder().decode(entries.get('manifest.json'))) as BundleManifest

const textOf = (entries: Map<string, Uint8Array>, path: string): string =>
  new TextDecoder().decode(entries.get(path) ?? new Uint8Array())

/** Every entry but the manifest is listed, and every size and sha256 is true. */
function expectManifestMatchesArchive(entries: Map<string, Uint8Array>): void {
  const manifest = manifestOf(entries)
  const listed = manifest.entries.map((entry) => entry.path).sort()
  const archived = [...entries.keys()].filter((path) => path !== 'manifest.json').sort()
  expect(listed).toEqual(archived)
  for (const entry of manifest.entries) {
    const bytes = entries.get(entry.path) ?? new Uint8Array()
    expect(entry.size, entry.path).toBe(bytes.byteLength)
    expect(entry.sha256, entry.path).toBe(sha256(bytes))
  }
}

/**
 * Unpack a bundle the way a host does: every entry written under `root`, so
 * `manifest.json` sits at the root, the config at `<root>/project/app.json` and
 * the static files under `<root>/public/`. Returns the config path a host's
 * `sovrium start` is given.
 */
async function extractBundle(archivePath: string, root: string): Promise<string> {
  const entries = await readArchive(archivePath)
  for (const [path, bytes] of entries) {
    const target = join(root, path)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, bytes)
  }
  return join(root, 'project', 'app.json')
}

/** `$env.CRM_SYNC_TOKEN` is declared by the Atelier config, so a boot supplies it. */
const BOOT_ENV = { CRM_SYNC_TOKEN: 'atelier-boot-token-test' } as const

/** An email template kept in the project, a private asset. */
const HELLO_TEMPLATE = '<p>Hello {{trigger.data.name}}</p>\n'

/** One asset, read by an email step's template. */
const ASSETS_APP_YAML = [
  'name: assets-repro',
  'assets:',
  '  - { path: templates/hello.html }',
  'automations:',
  '  - name: hello',
  '    trigger: { type: manual }',
  '    actions:',
  '      - name: send',
  '        type: email',
  '        operator: send',
  '        props:',
  '          to: someone@example.test',
  '          subject: Hello',
  '          template: { asset: templates/hello.html }',
  '',
].join('\n')

/** A project holding `app.yaml` and the template it declares under `assets`. */
async function writeAssetsProject(): Promise<Project> {
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-bundle-assets-'))
  const projectDir = join(scratch, 'assets-repro')
  await mkdir(join(projectDir, 'templates'), { recursive: true })
  await writeFile(join(projectDir, 'app.yaml'), ASSETS_APP_YAML)
  await writeFile(join(projectDir, 'templates', 'hello.html'), HELLO_TEMPLATE)
  return { scratch, projectDir, configPath: join(projectDir, 'app.yaml') }
}

/** An article of the Atelier handbook, read by a `contentDir` page. */
const INTRO_ARTICLE = [
  '---',
  'title: Introduction',
  '---',
  '# Introduction',
  '',
  'The Atelier handbook explains how the studio quotes, schedules and invoices a',
  'restoration job, from the first visit to the final payment.',
  '',
].join('\n')

/** The changelog a single `markdown.file` page reads, and syndicates with `rss: true`. */
const CHANGELOG_MARKDOWN = [
  '# Changelog',
  '',
  '## v1.1.0 — 1 October 2026',
  '',
  'Quotes can now be duplicated from a past job.',
  '',
  '## v1.0.0 — 1 September 2026',
  '',
  'The first release of the Atelier back office.',
  '',
].join('\n')

/**
 * The handbook app: its pages come through a `$ref` partial, so the paths a
 * page reads are relative to the config's directory, not the partial's.
 */
const CONTENT_APP_YAML = [
  'name: atelier-handbook',
  'pages:',
  '  $ref: ./config/pages.yaml',
  '',
].join('\n')

const CONTENT_PAGES_YAML = [
  '- name: docs',
  '  path: /docs/:slug',
  '  components: []',
  '  contentDir:',
  '    directory: content/docs/en',
  '    slugFrom: filename',
  "    include: '*.md'",
  '- name: changelog',
  '  path: /changelog',
  '  rss: true',
  '  components: []',
  '  markdown:',
  '    file: content/changelog.md',
  '',
].join('\n')

/** Write `files` (relative path → text) under `root`, creating every directory. */
async function writeFiles(root: string, files: Readonly<Record<string, string>>): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), text)
  }
}

/**
 * A project whose pages read files from disk: `files` is written under the
 * project directory (`app.yaml` included), and the config is its `app.yaml`.
 */
async function writePagesProject(
  slug: string,
  files: Readonly<Record<string, string>>
): Promise<Project> {
  const scratch = await mkdtemp(join(tmpdir(), 'sovrium-bundle-pages-'))
  const projectDir = join(scratch, slug)
  await writeFiles(projectDir, files)
  return { scratch, projectDir, configPath: join(projectDir, 'app.yaml') }
}

/** The handbook: a `contentDir` docs page and an `rss` changelog page, through a `$ref`. */
const writeHandbookProject = (): Promise<Project> =>
  writePagesProject('atelier-handbook', {
    'app.yaml': CONTENT_APP_YAML,
    'config/pages.yaml': CONTENT_PAGES_YAML,
    'content/docs/en/intro.md': INTRO_ARTICLE,
    'content/changelog.md': CHANGELOG_MARKDOWN,
  })

/** A handbook article with its title and sidebar order in front matter. */
const handbookArticle = (title: string, order: number, body: string): string =>
  ['---', `title: ${title}`, `order: ${order}`, '---', `# ${title}`, '', body, ''].join('\n')

/** Bundle `project` to `<scratch>/<name>`, asserting success; returns the archive path. */
async function bundleOrFail(project: Project, name: string): Promise<string> {
  const archivePath = join(project.scratch, name)
  const bundle = await captureCliCommand('bundle', [project.configPath, '--output', archivePath])
  expect(bundle.exitCode, `${bundle.stdout}\n${bundle.stderr}`).toBe(0)
  return archivePath
}

/** Stand-in bytes for the brand kit's web font. */
const SHARED_FONT_BYTES = 'wOF2-inter-variable-northwind'

interface SharedMonorepo extends Project {
  readonly root: string
  readonly appDir: string
}

/** The crm app listing the brand kit and the shared config, then `body`. */
const sharedCrmConfig = (body: readonly string[]): string =>
  ['name: crm', 'sharedFolders:', '  - ../../brand-kit', '  - ../../shared', ...body, ''].join('\n')

/**
 * A monorepo `atelier-suite/` with a brand kit (design tokens), a shared
 * folder (a footer template) and the crm app reading both, under a fresh
 * temp folder resolved to its real path. `files` (path from the monorepo
 * root → text) is written on top.
 */
async function writeSharedMonorepo(
  files: Readonly<Record<string, string>>
): Promise<SharedMonorepo> {
  const scratch = await realpath(await mkdtemp(join(tmpdir(), 'sovrium-bundle-shared-')))
  const root = join(scratch, 'atelier-suite')
  const appDir = join(root, 'apps', 'crm')
  await writeFiles(root, {
    'brand-kit/design.yaml': "colors:\n  primary: '#1d4ed8'\n  accent: '#f59e0b'\n",
    'shared/templates.yaml': [
      '- name: brand-footer',
      '  type: container',
      '  children:',
      "    - { type: text, content: 'Northwind Traders, since 1998' }",
      '',
    ].join('\n'),
    'apps/crm/app.yaml': sharedCrmConfig([
      'design:',
      '  $ref: ../../brand-kit/design.yaml',
      'components:',
      '  $ref: ../../shared/templates.yaml',
      'pages:',
      '  - name: home',
      '    path: /',
      '    components:',
      "      - { type: text, props: { level: h1 }, content: 'Customer accounts' }",
      '      - $ref: brand-footer',
    ]),
    ...files,
  })
  return { scratch, projectDir: appDir, configPath: join(appDir, 'app.yaml'), root, appDir }
}

/** The manifest entries whose path starts with `project/content/`, sorted. */
const contentEntriesOf = (entries: Map<string, Uint8Array>): readonly string[] =>
  manifestOf(entries)
    .entries.map((entry) => entry.path)
    .filter((path) => path.startsWith('project/content/'))
    .sort()

/** The studio's About page, read through a page-level `source.file` and no `markdown`. */
const ABOUT_MARKDOWN = [
  '# About the studio',
  '',
  'Atelier Marceau restores oak and walnut furniture for private clients and',
  'museums across the Rhône valley.',
  '',
].join('\n')

/** The legal notice, saved with an upper-case `.MD` extension. */
const LEGAL_MARKDOWN = '# Legal notice\n\nAtelier Marceau SARL, registered in Lyon.\n'

/** An embed a page names by `source.file` without being markdown. */
const BOOKING_WIDGET_HTML = '<div id="booking">Book a workshop visit</div>\n'

/** The studio site with one About page, reading `file` through `source.file`. */
const studioAboutConfig = (file: string): string =>
  [
    'name: atelier-studio',
    'pages:',
    '  - name: about',
    '    path: /about',
    '    components: []',
    `    source: { file: '${file}' }`,
    '',
  ].join('\n')

/**
 * The studio site: two pages read markdown through `source.file` alone — the
 * second with an upper-case `.MD`, which the renderer reads as markdown too —
 * and a third names an `.html` file, which no renderer reads, so nothing
 * should carry it.
 */
const writeStudioProject = (): Promise<Project> =>
  writePagesProject('atelier-studio', {
    'app.yaml': [
      'name: atelier-studio',
      'pages:',
      '  - name: about',
      '    path: /about',
      '    components: []',
      '    source: { file: content/about.md }',
      '  - name: legal',
      '    path: /legal',
      '    components: []',
      '    source: { file: content/Legal.MD }',
      '  - name: booking-widget',
      '    path: /booking',
      '    components: []',
      '    source: { file: content/booking-widget.html }',
      '',
    ].join('\n'),
    'content/about.md': ABOUT_MARKDOWN,
    'content/Legal.MD': LEGAL_MARKDOWN,
    'content/booking-widget.html': BOOKING_WIDGET_HTML,
  })

/**
 * The handbook with a sidebar whose `include` leaves out drafts/ (CLI-BUNDLE-025),
 * started from source and from its unpacked bundle: returns the sidebar links
 * of /docs/intro each time, for the caller to assert.
 */
const observeBundle025Sidebars = async (
  page: Page
): Promise<{ readonly fromSource: readonly string[]; readonly fromBundle: readonly string[] }> => {
  // The handbook with a sidebar, whose include '*.md' matches the two
  // top-level articles and leaves out the work in progress under drafts/
  const project = await writePagesProject('atelier-handbook', {
    'app.yaml': [
      'name: atelier-handbook',
      'pages:',
      '  - name: docs',
      '    path: /docs/:slug',
      '    components: []',
      '    contentDir:',
      '      directory: content/docs',
      '      slugFrom: filename',
      "      include: '*.md'",
      '      sort: { field: order, direction: asc }',
      '      nav: { enabled: true, labelFrom: title }',
      '    markdown: { layout: docs }',
      '',
    ].join('\n'),
    'content/docs/intro.md': handbookArticle('Introduction', 1, 'How the studio restores a piece.'),
    'content/docs/guide.md': handbookArticle(
      'Quoting a job',
      2,
      'From the first visit to the quote.'
    ),
    'content/docs/drafts/wip.md': handbookArticle('Night shifts', 3, 'Not written yet.'),
  })

  /** The sidebar links of /docs/intro on the server at `url`. */
  const sidebarOf = async (url: string): Promise<readonly string[]> => {
    const response = await page.goto(`${url}/docs/intro`)
    expect(response?.status()).toBe(200)
    return page
      .locator('[data-component="docs-sidebar-nav"]')
      .first()
      .locator('a')
      .evaluateAll((links) => links.map((link) => link.getAttribute('href') ?? ''))
  }

  try {
    // the handbook opened from source
    const source = await startCliWithConfigFile(project.configPath, { port: 0 })
    const fromSource = await sidebarOf(source.url).finally(() => source.cleanup())

    // the same project started from its unpacked bundle
    const archivePath = await bundleOrFail(project, 'handbook.tar.gz')
    const configPath = await extractBundle(archivePath, join(project.scratch, 'host'))
    const server = await startCliWithConfigFile(configPath, { port: 0 })
    const fromBundle = await sidebarOf(server.url).finally(() => server.cleanup())

    return { fromSource, fromBundle }
  } finally {
    await rm(project.scratch, { recursive: true, force: true })
  }
}

/**
 * CLI-BUNDLE-026 — a page whose `markdown.file` names a missing file is a
 * warning naming the page and the path; the archive is still written, without
 * it, and an existing file or an empty `contentDir` prints nothing.
 */
async function expectMissingMarkdownFileWarnedAndBundled(): Promise<void> {
  // GIVEN: the journal, whose notes page names content/notes.md under a
  // typo (content/note.md, which does not exist), beside a changelog page
  // whose file exists and a French docs page whose directory holds nothing yet
  const project = await writePagesProject('atelier-journal', {
    'app.yaml': [
      'name: atelier-journal',
      'pages:',
      '  - name: notes',
      '    path: /notes',
      '    components: []',
      '    markdown: { file: content/note.md }',
      '  - name: changelog',
      '    path: /changelog',
      '    components: []',
      '    markdown: { file: content/changelog.md }',
      '  - name: docs-fr',
      '    path: /fr/docs/:slug',
      '    components: []',
      '    contentDir: { directory: content/docs/fr, slugFrom: filename }',
      '',
    ].join('\n'),
    'content/notes.md': '# Workshop notes\n\nOak delivery moved to Thursday.\n',
    'content/changelog.md': CHANGELOG_MARKDOWN,
  })
  await mkdir(join(project.projectDir, 'content', 'docs', 'fr'), { recursive: true })
  try {
    // WHEN: the developer bundles it
    const archivePath = join(project.scratch, 'journal.tar.gz')
    const bundle = await captureCliCommand('bundle', [project.configPath, '--output', archivePath])
    const output = `${bundle.stdout}\n${bundle.stderr}`

    // THEN: the bundle succeeds — a missing file is a warning, not a refusal
    expect(bundle.exitCode, output).toBe(0)
    expect(await exists(archivePath), output).toBe(true)

    // AND: it warns, naming the page and the path it could not find
    const warning = output.split('\n').find((line) => line.includes('content/note.md'))
    expect(warning, `no line names the missing file:\n${output}`).toBeDefined()
    expect(warning).toMatch(/notes/)
    expect(warning).toMatch(/warn|not found|does not exist|missing/i)

    // AND: the archive carries the file that exists and nothing for the missing one
    const entries = await readArchive(archivePath)
    expect(contentEntriesOf(entries)).toEqual(['project/content/changelog.md'])
    expectManifestMatchesArchive(entries)

    // AND: neither the existing file nor the empty content directory is warned about
    expect(output).not.toContain('content/changelog.md')
    expect(output).not.toContain('content/docs/fr')
  } finally {
    await rm(project.scratch, { recursive: true, force: true })
  }
}

/** CLI-BUNDLE-035: shared by its @spec and the @regression. */
async function expectEnvironmentFilesLeftOutOfBundle(): Promise<void> {
  // GIVEN: the Atelier CRM project, with an environment file left in
  // public/, one in capitals deeper in it, one in seed/, and an example
  const project = await writeProject()
  const secret = `CRM_SYNC_TOKEN=${ENV_FILE_SECRET}\n`
  await mkdir(join(project.projectDir, 'public', 'shop'))
  await writeFile(join(project.projectDir, 'public', '.env'), secret)
  await writeFile(join(project.projectDir, 'public', 'shop', '.ENV.production'), secret)
  await writeFile(join(project.projectDir, 'seed', '.env.local'), secret)
  await writeFile(join(project.projectDir, 'public', '.env.example'), 'CRM_SYNC_TOKEN=\n')
  const archivePath = join(project.scratch, 'crm.tar.gz')

  try {
    // WHEN: the developer bundles it
    const bundle = await captureCliCommand('bundle', [project.configPath, '--output', archivePath])
    const output = `${bundle.stdout}\n${bundle.stderr}`
    expect(bundle.exitCode, output).toBe(0)

    // THEN: the archive holds the static files, the seed and the example,
    // and none of the three
    const entries = await readArchive(archivePath)
    expect([...entries.keys()].sort()).toEqual([
      'manifest.json',
      'project/app.json',
      'public/.env.example',
      'public/css/site.css',
      'public/robots.txt',
      'seed/clients.yaml',
    ])
    expectManifestMatchesArchive(entries)

    // AND: the output names each one as left out, without what it holds
    expect(output).toMatch(/left out/i)
    for (const path of ['public/.env', 'public/shop/.ENV.production', 'seed/.env.local']) {
      expect(output, `names ${path}`).toMatch(
        new RegExp(`(?<![\\w./-])${escapeRegExp(path)}(?![\\w-]|\\.\\w)`)
      )
    }
    expect(output).not.toContain(ENV_FILE_SECRET)
  } finally {
    await rm(project.scratch, { recursive: true, force: true })
  }
}

/** CLI-BUNDLE-036: shared by its @spec and the @regression. */
async function expectVersionControlFoldersNotBundled(): Promise<void> {
  // GIVEN: the Atelier CRM project, whose public/ is a repository of its own and
  // holds a .gitignore and a second repository's file in capitals
  const project = await writeProject()
  await writeFiles(join(project.projectDir, 'public'), {
    '.git/HEAD': 'ref: refs/heads/main\n',
    '.git/config': '[core]\n\tbare = false\n',
    '.gitignore': 'dist/\n',
    'shop/.GIT': 'gitdir: ../elsewhere\n',
  })
  const archivePath = join(project.scratch, 'crm.tar.gz')

  try {
    // WHEN: the developer bundles it
    const bundle = await captureCliCommand('bundle', [project.configPath, '--output', archivePath])
    const output = `${bundle.stdout}\n${bundle.stderr}`
    expect(bundle.exitCode, output).toBe(0)

    // THEN: the archive holds every file but those of the two
    const entries = await readArchive(archivePath)
    expect([...entries.keys()].sort()).toEqual([
      'manifest.json',
      'project/app.json',
      'public/.gitignore',
      'public/css/site.css',
      'public/robots.txt',
      'seed/clients.yaml',
    ])
    expectManifestMatchesArchive(entries)

    // AND: the output names both as left out, and says why
    expect(output).toMatch(/left out[^\n]*public\/\.git(?![\w/])/i)
    expect(output).toMatch(/left out[^\n]*public\/shop\/\.GIT(?![\w/])/i)
    expect(output).toMatch(/left out[^\n]*without asking/i)
  } finally {
    await rm(project.scratch, { recursive: true, force: true })
  }
}

/** CLI-BUNDLE-037: shared by its @spec and the @regression. */
async function expectLinkedAssetJudgedByItsRealPlace(): Promise<void> {
  // GIVEN: a project whose one asset is a link, and beside it the files a bundle
  // never carries: an environment file, a data directory's key, a repository's settings
  const project = await writeAssetsProject()
  const asset = join(project.projectDir, 'templates', 'hello.html')
  const secret = `STUDIO_BILLING_TOKEN=${ENV_FILE_SECRET}\n`
  await writeFiles(project.projectDir, {
    '.env': secret,
    'emails/.env.production': secret,
    '.sovrium/encryption-key': secret,
    '.git/config': secret,
    'emails/hello.html': HELLO_TEMPLATE,
  })
  const archivePath = join(project.scratch, 'assets.tar.gz')
  const bundleWithLinkTo = async (path: string) => {
    await rm(asset, { force: true })
    await symlink(join('..', path), asset)
    return captureCliCommand('bundle', [project.configPath, '--output', archivePath])
  }

  try {
    for (const path of [
      '.env',
      'emails/.env.production',
      '.sovrium/encryption-key',
      '.git/config',
    ]) {
      // WHEN: the developer bundles it with the link leading to one of them
      const refused = await bundleWithLinkTo(path)

      // THEN: it is refused in one sentence that names the asset, as the file itself is
      const output = `${path}\n${refused.stdout}\n${refused.stderr}`
      expect(refused.exitCode, output).toBe(1)
      expect(refused.stderr, output).toMatch(
        /^Error: .*"templates\/hello\.html".* so a bundle never carries it.*$/m
      )

      // AND: there is no archive, and what the file holds is not printed
      expect(await exists(archivePath), output).toBe(false)
      expect(output).not.toContain(ENV_FILE_SECRET)
    }

    // WHEN: the link leads to an ordinary file of the project
    const bundle = await bundleWithLinkTo('emails/hello.html')

    // THEN: the asset travels with what that file holds
    expect(bundle.exitCode, `${bundle.stdout}\n${bundle.stderr}`).toBe(0)
    const entries = await readArchive(archivePath)
    expect(Buffer.from(entries.get('project/templates/hello.html') ?? []).toString('utf8')).toBe(
      HELLO_TEMPLATE
    )
    expectManifestMatchesArchive(entries)
  } finally {
    await rm(project.scratch, { recursive: true, force: true })
  }
}

/** Nothing a server of this machine is set to, so a bundle reads the project's own settings. */
const NO_SERVER_SETTINGS = { SOVRIUM_DATA_DIR: '', DATABASE_URL: '', STORAGE_LOCAL_DIRECTORY: '' }

/** What the Atelier CRM project bundles to when nothing of a server is in it. */
const CRM_ENTRIES = [
  'manifest.json',
  'project/app.json',
  'public/css/site.css',
  'public/robots.txt',
  'seed/clients.yaml',
]

/** What a server writes in its data folder, and what a person keeps there. */
const DATA_FOLDER_FILES = {
  'database.db': ENV_FILE_SECRET,
  'database.db-wal': ENV_FILE_SECRET,
  'encryption-key': ENV_FILE_SECRET,
  'browser-sessions/bank/cookies.json': ENV_FILE_SECRET,
  'storage/contrat-2026-118.txt': ENV_FILE_SECRET,
  'history/0001.json': ENV_FILE_SECRET,
  'reports/last-error.json': ENV_FILE_SECRET,
  'heap-snapshots/heap.heapsnapshot': ENV_FILE_SECRET,
  'opening-hours.json': '{ "monday": "9-18" }\n',
}

/** CLI-BUNDLE-038: shared by its @spec and the @regression. */
async function expectServerFilesLeftOutWhereverTheyAre(): Promise<void> {
  // GIVEN: settings that put a server's files under public/ or seed/, given to
  // the command or written in the project's .env
  const named = ['database.db', 'encryption-key', 'browser-sessions', 'storage', 'history']
  const inData = (folder: string) => ({
    files: Object.fromEntries(
      Object.entries(DATA_FOLDER_FILES).map(([path, text]) => [`${folder}/${path}`, text])
    ),
    kept: [`${folder}/opening-hours.json`],
    leftOut: named.map((name) => `${folder}/${name}`),
  })
  const database = {
    files: { 'public/crm.db': ENV_FILE_SECRET, 'public/crm.db-wal': ENV_FILE_SECRET },
    kept: [],
    leftOut: ['public/crm.db', 'public/crm.db-wal'],
  }
  const cases = [
    { setting: { SOVRIUM_DATA_DIR: './public/data' }, ...inData('public/data') },
    { setting: { SOVRIUM_DATA_DIR: './seed/data' }, ...inData('seed/data') },
    { setting: { DATABASE_URL: 'file:./public/crm.db' }, ...database },
  ]
  for (const { setting, files, kept, leftOut } of cases) {
    for (const from of ['the environment', 'the .env file']) {
      const project = await writeProject()
      const label = `${JSON.stringify(setting)} from ${from}`
      const lines = Object.entries(setting).map(([name, value]) => `${name}=${value}\n`)
      await writeFiles(project.projectDir, files)
      if (from === 'the .env file') {
        await writeFile(join(project.projectDir, '.env'), lines.join(''))
      }
      try {
        // WHEN: the developer bundles the app
        const archivePath = join(project.scratch, 'crm.tar.gz')
        const bundle = await captureCliCommand('bundle', ['app.yaml', '--output', archivePath], {
          cwd: project.projectDir,
          env: { ...NO_SERVER_SETTINGS, ...(from === 'the environment' ? setting : {}) },
        })
        const output = `${label}\n${bundle.stdout}\n${bundle.stderr}`
        expect(bundle.exitCode, output).toBe(0)

        // THEN: the archive holds none of the server's files, and every other one
        const entries = await readArchive(archivePath)
        expect([...entries.keys()].sort(), output).toEqual([...CRM_ENTRIES, ...kept].sort())
        expectManifestMatchesArchive(entries)

        // AND: the output names what was left out, a folder once, and says why
        const [notice = ''] = output.split('\n').filter((line) => /^\s*left out /i.test(line))
        expect(notice, output).toMatch(/one server's own data/)
        for (const path of leftOut) expect(notice, output).toContain(path)
        expect(notice, output).not.toContain('contrat-2026-118')
      } finally {
        await rm(project.scratch, { recursive: true, force: true })
      }
    }
  }
}

/** Bundle a project from its own folder, with `env` as the only settings of a server. */
const bundleOf = async ({ projectDir, scratch }: Project, env: Record<string, string>) => {
  const archivePath = join(scratch, 'app.tar.gz')
  const result = await captureCliCommand('bundle', ['app.yaml', '--output', archivePath], {
    cwd: projectDir,
    env: { ...NO_SERVER_SETTINGS, ...env },
  })
  return { ...result, archivePath, output: `${result.stdout}\n${result.stderr}` }
}

/** CLI-BUNDLE-039: shared by its @spec and the @regression. */
async function expectUploadsNeverBundled(): Promise<void> {
  // GIVEN: an app whose server keeps the uploads in public/uploads, beside the
  // pictures of the site
  const project = await writeProject()
  await writeFiles(project.projectDir, {
    'public/uploads/contrat-2026-118.txt': ENV_FILE_SECRET,
    'public/uploads/devis/2026-119.txt': ENV_FILE_SECRET,
    'public/pictures/shop-front.svg': '<svg xmlns="http://www.w3.org/2000/svg" />\n',
  })
  // AND: two apps that name a file of the uploads folder, one as an asset, one as a page
  const own = { STORAGE_LOCAL_DIRECTORY: './uploads' }
  const upload = { 'uploads/terms.md': `# Terms\n\n${ENV_FILE_SECRET}\n` }
  const withAsset = await writePagesProject('atelier-asset', {
    'app.yaml': 'name: atelier-asset\nassets:\n  - { path: uploads/terms.md }\n',
    ...upload,
  })
  const withPage = await writePagesProject('atelier-page', {
    'app.yaml': [
      'name: atelier-page',
      'pages:',
      '  - name: terms',
      '    path: /terms',
      '    components: []',
      '    markdown: { file: uploads/terms.md }',
      '',
    ].join('\n'),
    ...upload,
  })
  try {
    // WHEN: the developer bundles the first
    const bundle = await bundleOf(project, { STORAGE_LOCAL_DIRECTORY: './public/uploads' })
    expect(bundle.exitCode, bundle.output).toBe(0)

    // THEN: the archive holds the picture and no upload
    const entries = await readArchive(bundle.archivePath)
    expect([...entries.keys()].sort()).toEqual(
      [...CRM_ENTRIES, 'public/pictures/shop-front.svg'].sort()
    )
    expectManifestMatchesArchive(entries)

    // AND: the output names the folder, once, and no file in it
    expect(bundle.output).toMatch(/left out public\/uploads(?![\w/]).*one server's own data/i)
    expect(bundle.output).not.toContain('2026-11')

    for (const app of [withAsset, withPage]) {
      // WHEN: they bundle an app that names an upload
      const refused = await bundleOf(app, own)

      // THEN: it is refused by name, and there is no archive
      expect(refused.exitCode, refused.output).toBe(1)
      expect(refused.stderr).toMatch(
        /^Error: .*uploads\/terms\.md.* so a bundle never carries it.*$/m
      )
      expect(await exists(refused.archivePath)).toBe(false)

      // WHEN: the uploads are kept in another folder
      // THEN: the same file is one of the project, and travels
      const carried = await bundleOf(app, { STORAGE_LOCAL_DIRECTORY: './files' })
      expect(carried.exitCode, carried.output).toBe(0)
      expect([...(await readArchive(carried.archivePath)).keys()]).toContain(
        'project/uploads/terms.md'
      )
    }
  } finally {
    for (const { scratch } of [project, withAsset, withPage]) {
      await rm(scratch, { recursive: true, force: true })
    }
  }
}

/** CLI-BUNDLE-040: shared by its @spec and the @regression. */
async function expectUploadsMixedWithTheSiteRefused(): Promise<void> {
  // GIVEN: an app whose server keeps the uploads in public/ itself, where
  // nothing tells an upload from a file of the site
  const project = await writeProject()
  const archivePath = join(project.scratch, 'crm.tar.gz')
  const bundleWith = (uploads: string) =>
    captureCliCommand('bundle', ['app.yaml', '--output', archivePath], {
      cwd: project.projectDir,
      env: { ...NO_SERVER_SETTINGS, STORAGE_LOCAL_DIRECTORY: uploads },
    })
  try {
    for (const uploads of ['./public', './seed']) {
      // WHEN: the developer bundles it
      const refused = await bundleWith(uploads)

      // THEN: it is refused, the setting is named, and there is no archive
      const output = `${uploads}\n${refused.stdout}\n${refused.stderr}`
      expect(refused.exitCode, output).toBe(1)
      expect(refused.stderr, output).toMatch(
        /^Error: STORAGE_LOCAL_DIRECTORY .* — nothing was written\.$/m
      )
      expect(await exists(archivePath), output).toBe(false)
    }

    // WHEN: the uploads folder is the one that holds public/
    const bundle = await bundleWith('.')

    // THEN: the site is bundled as it is
    expect(bundle.exitCode, `${bundle.stdout}\n${bundle.stderr}`).toBe(0)
    expect([...(await readArchive(archivePath)).keys()].sort()).toEqual(CRM_ENTRIES)
  } finally {
    await rm(project.scratch, { recursive: true, force: true })
  }
}

test.describe('US-CLI-COMMANDS-BUNDLE: package an app into one verified deployment archive', () => {
  test(
    'CLI-BUNDLE-001: sovrium bundle writes one archive holding the resolved config as JSON, the public files and the seed files, each listed in manifest.json with its sha256',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the Atelier CRM project — a $ref, an $env reference, a public/
      // tree, a seed/ folder and a .env holding the referenced secret
      const project = await writeProject()
      try {
        const archivePath = join(project.scratch, 'atelier-crm-2026-10-08.tar.gz')
        const before = Date.now()

        // WHEN: the developer bundles it
        const bundle = await captureCliCommand('bundle', [
          project.configPath,
          '--output',
          archivePath,
        ])

        // THEN: one archive is written and the command says where, with its size
        expect(bundle.exitCode).toBe(0)
        expect(bundle.stdout).toMatch(
          new RegExp(
            `^Bundle written to ${escapeRegExp(archivePath)} \\(\\d+ files, \\d+(\\.\\d)? (B|KB|MB)\\)\\.$`,
            'm'
          )
        )

        // AND: the manifest identifies the format, the engine, the app and the moment
        const entries = await readArchive(archivePath)
        const manifest = manifestOf(entries)
        expect(manifest.format).toBe('sovrium-bundle')
        expect(manifest.formatVersion).toBe(1)
        expect(manifest.engine).toEqual({ minVersion: ENGINE_VERSION })
        expect(manifest.app).toEqual({ name: '@atelier/crm', slug: 'atelier-crm' })
        const createdAt = Date.parse(manifest.createdAt)
        expect(createdAt).toBeGreaterThanOrEqual(before - 1000)
        expect(createdAt).toBeLessThanOrEqual(Date.now())

        // AND: exactly the app's files are in it — the resolved config, the two
        // public files and the seed file; never the YAML sources or the .env
        expect([...entries.keys()].sort()).toEqual([
          'manifest.json',
          'project/app.json',
          'public/css/site.css',
          'public/robots.txt',
          'seed/clients.yaml',
        ])

        // AND: project/app.json is the document resolved — the $ref inlined,
        // nothing added — and the $env reference is kept as a reference
        expect(JSON.parse(textOf(entries, 'project/app.json'))).toEqual(RESOLVED_CONFIG)

        // AND: configHash is the sha256 of that resolved config
        expect(manifest.configHash).toBe(
          sha256(entries.get('project/app.json') ?? new Uint8Array())
        )

        // AND: the static and seed files are byte for byte what the project holds
        expect(textOf(entries, 'public/robots.txt')).toBe(ROBOTS_TXT)
        expect(textOf(entries, 'public/css/site.css')).toBe(SITE_CSS)
        expect(textOf(entries, 'seed/clients.yaml')).toBe(SEED_CLIENTS)

        // AND: every entry but the manifest is listed with a true size and sha256
        expectManifestMatchesArchive(entries)

        // AND: the secret from .env appears nowhere in the archive
        for (const bytes of entries.values()) {
          expect(Buffer.from(bytes).includes(ENV_FILE_SECRET)).toBe(false)
        }

        // AND: the config it carries validates on its own, once unpacked
        const unpacked = join(project.scratch, 'unpacked')
        await mkdir(unpacked)
        await writeFile(join(unpacked, 'app.json'), entries.get('project/app.json') ?? '')
        const revalidated = await captureCliCommand('validate', [join(unpacked, 'app.json')])
        expect(revalidated.exitCode).toBe(0)
      } finally {
        await rm(project.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-BUNDLE-002: a TypeScript config is evaluated and bundled as JSON, never as TypeScript',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project whose config is an app.ts that computes part of itself
      const scratch = await mkdtemp(join(tmpdir(), 'sovrium-bundle-'))
      const projectDir = join(scratch, 'atelier-crm')
      await mkdir(projectDir, { recursive: true })
      const configPath = join(projectDir, 'app.ts')
      await writeFile(
        configPath,
        [
          "const cities = ['Lyon', 'Nantes', 'Lille']",
          'export default {',
          "  name: 'atelier-crm',",
          '  tables: [',
          '    {',
          '      id: 1,',
          "      name: 'clients',",
          '      fields: [',
          "        { id: 1, name: 'name', type: 'single-line-text' },",
          "        { id: 2, name: 'city', type: 'single-select', options: cities },",
          '      ],',
          '    },',
          '  ],',
          '}',
          '',
        ].join('\n')
      )
      try {
        const archivePath = join(scratch, 'crm.tar.gz')

        // WHEN: the developer bundles it
        const bundle = await captureCliCommand('bundle', [configPath, '--output', archivePath])

        // THEN: it succeeds, and the archive holds the evaluated config as JSON
        expect(bundle.exitCode).toBe(0)
        const entries = await readArchive(archivePath)
        const config = JSON.parse(textOf(entries, 'project/app.json')) as {
          readonly tables: readonly {
            readonly fields: readonly { readonly options?: readonly string[] }[]
          }[]
        }
        expect(config.tables[0]?.fields[1]?.options).toEqual(['Lyon', 'Nantes', 'Lille'])

        // AND: no TypeScript source travels with it
        expect([...entries.keys()].some((path) => path.endsWith('.ts'))).toBe(false)
        expect(textOf(entries, 'project/app.json')).not.toContain('export default')
        expectManifestMatchesArchive(entries)
      } finally {
        await rm(scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-BUNDLE-003: an invalid config is refused with the validate report, exit code 1, and nothing written',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project whose config names a field type that does not exist
      const project = await writeProject()
      await writeFile(
        join(project.projectDir, 'config', 'tables.yaml'),
        TABLES_YAML.replace('type: single-line-text', 'type: single-line-txt')
      )
      const outDir = join(project.scratch, 'out')
      await mkdir(outDir)
      try {
        const archivePath = join(outDir, 'crm.tar.gz')

        // WHEN: the developer validates it, then bundles it
        const validate = await captureCliCommand('validate', [project.configPath])
        const bundle = await captureCliCommand('bundle', [
          project.configPath,
          '--output',
          archivePath,
        ])

        // THEN: validate refuses it (the control proving the config is invalid)
        expect(validate.exitCode).toBe(1)
        const validateReport = `${validate.stdout}\n${validate.stderr}`
        expect(validateReport).toContain('Unknown field type "single-line-txt" in field "name"')

        // AND: bundle refuses it with the same report and exit code 1
        expect(bundle.exitCode).toBe(1)
        const bundleReport = `${bundle.stdout}\n${bundle.stderr}`
        expect(bundleReport).toContain('Validation failed.')
        expect(bundleReport).toContain('Unknown field type "single-line-txt" in field "name"')

        // AND: nothing was written — not at --output, not beside it
        expect(await exists(archivePath)).toBe(false)
        expect(await readdir(outDir)).toEqual([])

        // WHEN: it is bundled without --output, from an empty directory
        const unnamed = await captureCliCommand('bundle', [project.configPath], { cwd: outDir })

        // THEN: refused again, and the directory stays empty
        expect(unnamed.exitCode).toBe(1)
        expect(await readdir(outDir)).toEqual([])
      } finally {
        await rm(project.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-BUNDLE-004: a $ref target outside the config directory is refused, named, and nothing is written',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project whose tables live in a sibling directory, outside the
      // project — a config validate accepts
      const project = await writeProject()
      const sharedDir = join(project.scratch, 'shared')
      await mkdir(sharedDir)
      const outsideTables = join(sharedDir, 'tables.yaml')
      await writeFile(outsideTables, TABLES_YAML)
      await writeFile(
        project.configPath,
        APP_YAML.replace('./config/tables.yaml', '../shared/tables.yaml')
      )
      try {
        const validate = await captureCliCommand('validate', [project.configPath])
        expect(validate.exitCode).toBe(0)
        const archivePath = join(project.scratch, 'crm.tar.gz')

        // WHEN: the developer bundles it
        const bundle = await captureCliCommand('bundle', [
          project.configPath,
          '--output',
          archivePath,
        ])

        // THEN: it is refused, the out-of-tree file is named, and nothing is written
        expect(bundle.exitCode).toBe(1)
        expect(`${bundle.stdout}\n${bundle.stderr}`).toContain(outsideTables)
        expect(await exists(archivePath)).toBe(false)
      } finally {
        await rm(project.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-BUNDLE-005: without --output the archive lands in the current directory as sovrium-bundle-<slug>-<date>-<time>.tar.gz',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the Atelier CRM project, whose scoped name is @atelier/crm
      const project = await writeProject()
      const outDir = join(project.scratch, 'out')
      await mkdir(outDir)
      try {
        // WHEN: the developer bundles it from an empty directory, naming no file
        const bundle = await captureCliCommand('bundle', [project.configPath], { cwd: outDir })

        // THEN: one dated archive lands there, named after the URL-safe slug
        expect(bundle.exitCode).toBe(0)
        const written = await readdir(outDir)
        expect(written).toHaveLength(1)
        expect(written[0]).toMatch(/^sovrium-bundle-atelier-crm-\d{8}-\d{6}\.tar\.gz$/)

        // AND: its path is printed, and it is a real bundle
        expect(bundle.stdout).toContain(written[0])
        const entries = await readArchive(join(outDir, written[0] ?? ''))
        expect(manifestOf(entries).app.slug).toBe('atelier-crm')
      } finally {
        await rm(project.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-BUNDLE-006: the static files follow SOVRIUM_PUBLIC_DIR — another directory is bundled as public/, and none leaves them out',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the Atelier CRM project, and a second static tree elsewhere
      const project = await writeProject()
      const brandDir = join(project.scratch, 'brand-site')
      await mkdir(brandDir)
      const brandIndex = '<!doctype html><title>Atelier</title>\n'
      await writeFile(join(brandDir, 'index.html'), brandIndex)
      try {
        // WHEN: the developer bundles with SOVRIUM_PUBLIC_DIR pointing at it
        const elsewhere = join(project.scratch, 'elsewhere.tar.gz')
        const pointed = await captureCliCommand(
          'bundle',
          [project.configPath, '--output', elsewhere],
          { env: { SOVRIUM_PUBLIC_DIR: brandDir } }
        )

        // THEN: that directory is bundled as public/, instead of the project's own
        expect(pointed.exitCode).toBe(0)
        const pointedEntries = await readArchive(elsewhere)
        const pointedPublic = [...pointedEntries.keys()].filter((p) => p.startsWith('public/'))
        expect(pointedPublic).toEqual(['public/index.html'])
        expect(textOf(pointedEntries, 'public/index.html')).toBe(brandIndex)
        expectManifestMatchesArchive(pointedEntries)

        // WHEN: the developer bundles with SOVRIUM_PUBLIC_DIR=none
        const without = join(project.scratch, 'without.tar.gz')
        const optedOut = await captureCliCommand(
          'bundle',
          [project.configPath, '--output', without],
          { env: { SOVRIUM_PUBLIC_DIR: 'none' } }
        )

        // THEN: no static file is bundled, and the rest still is
        expect(optedOut.exitCode).toBe(0)
        const withoutEntries = await readArchive(without)
        expect([...withoutEntries.keys()].some((p) => p.startsWith('public/'))).toBe(false)
        expect(withoutEntries.has('project/app.json')).toBe(true)
        expect(withoutEntries.has('seed/clients.yaml')).toBe(true)
      } finally {
        await rm(project.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-BUNDLE-007: starting the config of an extracted bundle serves the bundle public/ files by default',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the Atelier CRM project bundled, and the archive unpacked the way
      // a host unpacks it — manifest.json at the root, the config at
      // project/app.json, the static files under public/ beside project/
      const project = await writeProject()
      try {
        const archivePath = join(project.scratch, 'atelier.tar.gz')
        const bundle = await captureCliCommand('bundle', [
          project.configPath,
          '--output',
          archivePath,
        ])
        expect(bundle.exitCode).toBe(0)
        const root = join(project.scratch, 'rev-1')
        const configPath = await extractBundle(archivePath, root)
        expect(await exists(join(root, 'manifest.json'))).toBe(true)
        expect(await readFile(join(root, 'public', 'css', 'site.css'), 'utf8')).toBe(SITE_CSS)

        // WHEN: the host starts that config, with no SOVRIUM_PUBLIC_DIR and no flag
        const server = await startCliWithConfigFile(configPath, { port: 0, env: BOOT_ENV })
        try {
          // THEN: the app is up
          expect((await fetch(`${server.url}/api/health`)).status).toBe(200)

          // AND: a file of the bundle's public/ is served with its bytes
          const response = await fetch(`${server.url}/css/site.css`)
          expect(response.status).toBe(200)
          expect(await response.text()).toBe(SITE_CSS)
        } finally {
          await server.cleanup()
        }
      } finally {
        await rm(project.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-BUNDLE-008: an explicit SOVRIUM_PUBLIC_DIR still wins over an extracted bundle public/ — another directory is served instead, and none serves nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the Atelier CRM project bundled and unpacked as a host does, and
      // a second static tree elsewhere on the host
      const project = await writeProject()
      try {
        const archivePath = join(project.scratch, 'atelier.tar.gz')
        const bundle = await captureCliCommand('bundle', [
          project.configPath,
          '--output',
          archivePath,
        ])
        expect(bundle.exitCode).toBe(0)
        const configPath = await extractBundle(archivePath, join(project.scratch, 'rev-1'))
        const maintenanceDir = join(project.scratch, 'maintenance')
        await mkdir(maintenanceDir)
        const notice = 'Back at 14:00.\n'
        await writeFile(join(maintenanceDir, 'notice.txt'), notice)

        // WHEN: the host starts it with SOVRIUM_PUBLIC_DIR pointing at that tree
        const pointed = await startCliWithConfigFile(configPath, {
          port: 0,
          env: { ...BOOT_ENV, SOVRIUM_PUBLIC_DIR: maintenanceDir },
        })
        try {
          // THEN: that directory is served, and the bundle's own public/ is not
          const served = await fetch(`${pointed.url}/notice.txt`)
          expect(served.status).toBe(200)
          expect(await served.text()).toBe(notice)
          expect((await fetch(`${pointed.url}/css/site.css`)).status).toBe(404)
        } finally {
          await pointed.cleanup()
        }

        // WHEN: the host starts it with SOVRIUM_PUBLIC_DIR=none
        const optedOut = await startCliWithConfigFile(configPath, {
          port: 0,
          env: { ...BOOT_ENV, SOVRIUM_PUBLIC_DIR: 'none' },
        })
        try {
          // THEN: the app is up, and no static file is served — not the bundle's
          expect((await fetch(`${optedOut.url}/api/health`)).status).toBe(200)
          expect((await fetch(`${optedOut.url}/css/site.css`)).status).toBe(404)
        } finally {
          await optedOut.cleanup()
        }
      } finally {
        await rm(project.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-BUNDLE-009: the files declared under assets travel as project/<path>, each listed in manifest.json with its sha256',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an email automation whose template is the private asset
      // templates/hello.html
      const project = await writeAssetsProject()
      try {
        // WHEN: the developer bundles it
        const archivePath = join(project.scratch, 'assets.tar.gz')
        const bundle = await captureCliCommand('bundle', [
          project.configPath,
          '--output',
          archivePath,
        ])
        expect(bundle.exitCode, `${bundle.stdout}\n${bundle.stderr}`).toBe(0)

        // THEN: the archive holds the template beside the config, byte for byte
        const entries = await readArchive(archivePath)
        expect(
          [...entries.keys()].sort(),
          'the archive carries the config that declares the asset, but not the asset'
        ).toContain('project/templates/hello.html')
        expect(textOf(entries, 'project/templates/hello.html')).toBe(HELLO_TEMPLATE)

        // AND: the manifest lists it with its size and sha256, like every other entry
        const listed = manifestOf(entries).entries.find(
          (entry) => entry.path === 'project/templates/hello.html'
        )
        expect(listed?.sha256).toBe(sha256(new TextEncoder().encode(HELLO_TEMPLATE)))
        expectManifestMatchesArchive(entries)
      } finally {
        await rm(project.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-BUNDLE-010: the config of an extracted bundle that declares assets validates and boots',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the assets project bundled, and the archive unpacked the way a
      // host unpacks it
      const project = await writeAssetsProject()
      try {
        const archivePath = join(project.scratch, 'assets.tar.gz')
        const bundle = await captureCliCommand('bundle', [
          project.configPath,
          '--output',
          archivePath,
        ])
        expect(bundle.exitCode).toBe(0)
        const configPath = await extractBundle(archivePath, join(project.scratch, 'rev-57'))

        // WHEN: the host re-checks the config it carries
        const validation = await captureCliCommand('validate', [configPath])

        // THEN: the asset is found beside it — a config unpacked without its asset
        // fails it with "does not exist in the project directory"
        expect(validation.exitCode, `${validation.stdout}\n${validation.stderr}`).toBe(0)

        // WHEN: the host starts it
        const server = await startCliWithConfigFile(configPath, { port: 0 })
        try {
          // THEN: the app is up
          expect((await fetch(`${server.url}/api/health`)).status).toBe(200)
        } finally {
          await server.cleanup()
        }
      } finally {
        await rm(project.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-BUNDLE-011: a declared asset whose file is missing is refused by name before anything is written',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // A control: `bundle` validates the way `sovrium validate` does, and that
      // check reads the asset files — this pins it, so carrying assets never weakens
      // it.
      // GIVEN: the assets project with its template deleted
      const project = await writeAssetsProject()
      await rm(join(project.projectDir, 'templates', 'hello.html'))
      try {
        // WHEN: the developer bundles it
        const archivePath = join(project.scratch, 'missing.tar.gz')
        const bundle = await captureCliCommand('bundle', [
          project.configPath,
          '--output',
          archivePath,
        ])

        // THEN: refused, naming the asset, and no archive exists
        expect(bundle.exitCode).toBe(1)
        expect(`${bundle.stdout}\n${bundle.stderr}`).toContain('templates/hello.html')
        expect(await exists(archivePath)).toBe(false)
      } finally {
        await rm(project.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-BUNDLE-012: the markdown files a contentDir page matches travel as project/<directory>/<file>, each listed in manifest.json with its sha256',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the handbook — a docs page, declared in a $ref partial, whose
      // contentDir reads content/docs/en with include '*.md', and one article
      const project = await writeHandbookProject()
      try {
        // WHEN: the developer bundles it
        const archivePath = await bundleOrFail(project, 'handbook.tar.gz')

        // THEN: the article travels beside the config, byte for byte, at the
        // path the page reads it from relative to the config directory
        const entries = await readArchive(archivePath)
        expect(
          [...entries.keys()].sort(),
          'the archive carries the docs page but not the article it renders'
        ).toContain('project/content/docs/en/intro.md')
        expect(textOf(entries, 'project/content/docs/en/intro.md')).toBe(INTRO_ARTICLE)

        // AND: the manifest lists it with its sha256, like every other entry
        const listed = manifestOf(entries).entries.find(
          (entry) => entry.path === 'project/content/docs/en/intro.md'
        )
        expect(listed?.sha256).toBe(sha256(new TextEncoder().encode(INTRO_ARTICLE)))
        expectManifestMatchesArchive(entries)

        // AND: the $ref partial still travels inlined, never as a source file
        expect(entries.has('project/config/pages.yaml')).toBe(false)
      } finally {
        await rm(project.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-BUNDLE-013: a contentDir page started from an extracted bundle renders the article it renders from source',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the handbook, which renders its article from source — the
      // control that proves the page config is right
      const project = await writeHandbookProject()
      try {
        const source = await startCliWithConfigFile(project.configPath, { port: 0 })
        try {
          const fromSource = await fetch(`${source.url}/docs/intro`)
          expect(fromSource.status).toBe(200)
          expect(await fromSource.text()).toContain('quotes, schedules and invoices')
        } finally {
          await source.cleanup()
        }

        // AND: the same project bundled, and the archive unpacked the way a
        // host unpacks it
        const archivePath = await bundleOrFail(project, 'handbook.tar.gz')
        const configPath = await extractBundle(archivePath, join(project.scratch, 'rev-126'))

        // WHEN: the host starts the unpacked config and a reader opens the article
        const server = await startCliWithConfigFile(configPath, { port: 0 })
        try {
          const response = await fetch(`${server.url}/docs/intro`)

          // THEN: the article is there — not the page chrome around an empty body
          expect(response.status).toBe(200)
          expect(await response.text()).toContain('quotes, schedules and invoices')
        } finally {
          await server.cleanup()
        }
      } finally {
        await rm(project.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-BUNDLE-014: the file a markdown.file page names travels as project/<file>, listed in manifest.json with its sha256',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the handbook, whose changelog page reads markdown.file
      // content/changelog.md and publishes it with rss: true
      const project = await writeHandbookProject()
      try {
        // WHEN: the developer bundles it
        const archivePath = await bundleOrFail(project, 'handbook.tar.gz')

        // THEN: the changelog travels beside the config, byte for byte
        const entries = await readArchive(archivePath)
        expect(
          [...entries.keys()].sort(),
          'the archive carries the changelog page but not the file it reads'
        ).toContain('project/content/changelog.md')
        expect(textOf(entries, 'project/content/changelog.md')).toBe(CHANGELOG_MARKDOWN)

        // AND: the manifest lists it with its sha256
        const listed = manifestOf(entries).entries.find(
          (entry) => entry.path === 'project/content/changelog.md'
        )
        expect(listed?.sha256).toBe(sha256(new TextEncoder().encode(CHANGELOG_MARKDOWN)))
        expectManifestMatchesArchive(entries)
      } finally {
        await rm(project.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-BUNDLE-015: an rss markdown.file page started from an extracted bundle serves the /feed.xml it serves from source',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the handbook, whose /feed.xml answers from source — the control
      const project = await writeHandbookProject()
      try {
        const source = await startCliWithConfigFile(project.configPath, { port: 0 })
        try {
          const fromSource = await fetch(`${source.url}/feed.xml`)
          expect(fromSource.status).toBe(200)
          expect(await fromSource.text()).toContain('v1.1.0')
        } finally {
          await source.cleanup()
        }

        // AND: the same project bundled and unpacked the way a host unpacks it
        const archivePath = await bundleOrFail(project, 'handbook.tar.gz')
        const configPath = await extractBundle(archivePath, join(project.scratch, 'rev-127'))

        // WHEN: the host starts the unpacked config and a feed reader polls it
        const server = await startCliWithConfigFile(configPath, { port: 0 })
        try {
          const response = await fetch(`${server.url}/feed.xml`)

          // THEN: the feed answers, one item per release of the changelog
          expect(response.status).toBe(200)
          const feed = await response.text()
          expect(feed).toContain('v1.1.0')
          expect(feed).toContain('v1.0.0')
          expect(feed.match(/<item>/g) ?? []).toHaveLength(2)
        } finally {
          await server.cleanup()
        }
      } finally {
        await rm(project.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-BUNDLE-016: only the files a contentDir include matches are packed, and a nested file keeps its path relative to the directory',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: two contentDir pages — guides with the default include
      // (**/*.md, nested folders), blog with include '*.md' (top level only)
      // — beside files neither include matches
      const project = await writePagesProject('atelier-site', {
        'app.yaml': [
          'name: atelier-site',
          'pages:',
          '  - name: guides',
          '    path: /guides/:path*',
          '    components: []',
          '    contentDir:',
          '      directory: content/guides',
          '      slugFrom: filepath',
          '  - name: blog',
          '    path: /blog/:slug',
          '    components: []',
          '    contentDir:',
          '      directory: content/blog',
          '      slugFrom: filename',
          "      include: '*.md'",
          '',
        ].join('\n'),
        'content/guides/getting-started.md': '# Getting started\n\nOpen a job from a quote.\n',
        'content/guides/deploy/scaleway.md': '# Deploy on Scaleway\n\nOne instance per app.\n',
        'content/guides/deploy/notes.txt': 'Ask Camille for the DNS zone before the move.\n',
        'content/blog/launch.md': '# We are live\n\nThe back office opens on Monday.\n',
        'content/blog/archive/2025-retrospective.md': '# 2025 in review\n\nForty jobs closed.\n',
      })
      try {
        // WHEN: the developer bundles it
        const archivePath = await bundleOrFail(project, 'site.tar.gz')

        // THEN: exactly the matched files travel, each at its path under its
        // directory — the nested guide included, the .txt note and the blog's
        // nested archive post (outside '*.md') left out
        const entries = await readArchive(archivePath)
        expect(contentEntriesOf(entries)).toEqual([
          'project/content/blog/launch.md',
          'project/content/guides/deploy/scaleway.md',
          'project/content/guides/getting-started.md',
        ])
        expect(textOf(entries, 'project/content/guides/deploy/scaleway.md')).toBe(
          '# Deploy on Scaleway\n\nOne instance per app.\n'
        )
        expectManifestMatchesArchive(entries)
      } finally {
        await rm(project.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-BUNDLE-017: a page that reads a file outside the config directory — an absolute or ../ contentDir.directory, or a ../ markdown.file — is refused by name, and nothing is written',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a shared folder beside the project, holding real markdown —
      // so a refusal is about where the files are, never that they are missing
      const scratch = await mkdtemp(join(tmpdir(), 'sovrium-bundle-outside-'))
      const projectDir = join(scratch, 'atelier-handbook')
      const sharedDocs = join(scratch, 'shared-docs')
      await writeFiles(scratch, {
        'shared-docs/intro.md': INTRO_ARTICLE,
        'shared-notes/changelog.md': CHANGELOG_MARKDOWN,
      })
      await mkdir(projectDir)
      const pageConfigs: readonly {
        readonly name: string
        readonly page: string
        readonly named: string
      }[] = [
        {
          name: 'absolute',
          page: `    contentDir: { directory: '${sharedDocs}', slugFrom: filename }`,
          named: sharedDocs,
        },
        {
          name: 'parent',
          page: "    contentDir: { directory: '../shared-docs', slugFrom: filename }",
          named: 'shared-docs',
        },
        {
          name: 'markdown',
          page: "    markdown: { file: '../shared-notes/changelog.md' }",
          named: 'shared-notes',
        },
      ]
      try {
        for (const config of pageConfigs) {
          const configPath = join(projectDir, `${config.name}.yaml`)
          await writeFile(
            configPath,
            [
              'name: atelier-handbook',
              'pages:',
              '  - name: docs',
              '    path: /docs/:slug',
              '    components: []',
              config.page,
              '',
            ].join('\n')
          )

          // WHEN: the developer bundles it
          const archivePath = join(scratch, `${config.name}.tar.gz`)
          const bundle = await captureCliCommand('bundle', [configPath, '--output', archivePath])

          // THEN: refused, naming the outside path, and no archive exists
          expect(bundle.exitCode, config.name).toBe(1)
          expect(`${bundle.stdout}\n${bundle.stderr}`, config.name).toContain(config.named)
          expect(await exists(archivePath), config.name).toBe(false)
        }
      } finally {
        await rm(scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-BUNDLE-018: a contentDir directory that does not exist yet is accepted, as sovrium start accepts it, and carries no file',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // A control: `sovrium validate` accepts a missing content directory (with a
      // warning, CLI-BUNDLE-029) and `sovrium start` boots with it, so `bundle` must
      // not refuse one: a translation not written yet is legitimate.
      // GIVEN: a French docs page whose directory has not been created
      const project = await writePagesProject('atelier-handbook', {
        'app.yaml': [
          'name: atelier-handbook',
          'pages:',
          '  - name: docs-fr',
          '    path: /fr/docs/:slug',
          '    components: []',
          '    contentDir:',
          '      directory: content/docs/fr',
          '      slugFrom: filename',
          '',
        ].join('\n'),
      })
      try {
        // WHEN: the developer bundles it
        const archivePath = await bundleOrFail(project, 'handbook-fr.tar.gz')

        // THEN: the archive holds the config and nothing for that page
        const entries = await readArchive(archivePath)
        expect([...entries.keys()].sort()).toEqual(['manifest.json', 'project/app.json'])
        expectManifestMatchesArchive(entries)
      } finally {
        await rm(project.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-BUNDLE-019: a file read by two pages, or also declared under assets, travels as a single entry',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the handbook, its content files also declared under assets — plus a
      // second page over the same content directory, and an article no asset
      // declares
      const project = await writePagesProject('atelier-handbook', {
        'app.yaml': [
          'name: atelier-handbook',
          'assets:',
          '  - { path: content/docs/en/intro.md, kind: text }',
          '  - { path: content/changelog.md, kind: text }',
          'pages:',
          '  - name: docs',
          '    path: /docs/:slug',
          '    components: []',
          '    contentDir: { directory: content/docs/en, slugFrom: filename }',
          '  - name: handbook',
          '    path: /handbook/:slug',
          '    components: []',
          '    contentDir: { directory: content/docs/en, slugFrom: filename }',
          '  - name: changelog',
          '    path: /changelog',
          '    rss: true',
          '    components: []',
          '    markdown: { file: content/changelog.md }',
          '',
        ].join('\n'),
        'content/docs/en/intro.md': INTRO_ARTICLE,
        'content/docs/en/install.md': '# Install\n\nDownload the binary and run sovrium start.\n',
        'content/changelog.md': CHANGELOG_MARKDOWN,
      })
      try {
        // WHEN: the developer bundles it
        const archivePath = await bundleOrFail(project, 'handbook.tar.gz')

        // THEN: every content file is listed exactly once — the asset, the
        // markdown.file and the two pages over one directory never duplicate
        const entries = await readArchive(archivePath)
        expect(contentEntriesOf(entries)).toEqual([
          'project/content/changelog.md',
          'project/content/docs/en/install.md',
          'project/content/docs/en/intro.md',
        ])
        expectManifestMatchesArchive(entries)
      } finally {
        await rm(project.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-BUNDLE-020: a page file that would land on project/app.json is refused by name, and nothing is written',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a page whose markdown.file is an App.json beside the config —
      // compared case-blind, as an asset is, since a case-insensitive disk
      // would unpack it over the config entry
      const project = await writePagesProject('atelier-handbook', {
        'app.yaml': [
          'name: atelier-handbook',
          'pages:',
          '  - name: notes',
          '    path: /notes',
          '    components: []',
          '    markdown: { file: App.json }',
          '',
        ].join('\n'),
        'App.json': '# Notes\n\nKept in a file named like a config by mistake.\n',
      })
      try {
        // WHEN: the developer bundles it
        const archivePath = join(project.scratch, 'collision.tar.gz')
        const bundle = await captureCliCommand('bundle', [
          project.configPath,
          '--output',
          archivePath,
        ])

        // THEN: refused, naming the file, and no archive exists
        expect(bundle.exitCode).toBe(1)
        expect(`${bundle.stdout}\n${bundle.stderr}`).toContain('App.json')
        expect(await exists(archivePath)).toBe(false)
      } finally {
        await rm(project.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-BUNDLE-021: the markdown file a page names with source.file travels as project/<file>, listed in manifest.json with its sha256 — a .md file in any case, never another extension',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the studio site — /about reads content/about.md and /legal reads
      // content/Legal.MD through source.file alone, and /booking names an
      // .html file the renderer does not read as markdown
      const project = await writeStudioProject()
      try {
        // WHEN: the developer bundles it
        const archivePath = await bundleOrFail(project, 'studio.tar.gz')

        // THEN: both markdown files travel beside the config, byte for byte
        const entries = await readArchive(archivePath)
        expect(
          contentEntriesOf(entries),
          'the archive carries the about page but not the markdown it renders'
        ).toEqual(['project/content/Legal.MD', 'project/content/about.md'])
        expect(textOf(entries, 'project/content/about.md')).toBe(ABOUT_MARKDOWN)
        expect(textOf(entries, 'project/content/Legal.MD')).toBe(LEGAL_MARKDOWN)

        // AND: the manifest lists each with its sha256, like every other entry
        const listed = manifestOf(entries).entries.find(
          (entry) => entry.path === 'project/content/about.md'
        )
        expect(listed?.sha256).toBe(sha256(new TextEncoder().encode(ABOUT_MARKDOWN)))
        expectManifestMatchesArchive(entries)

        // AND: the .html source.file stays out — no page reads it
        expect(entries.has('project/content/booking-widget.html')).toBe(false)
      } finally {
        await rm(project.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-BUNDLE-022: a source.file markdown page started from an extracted bundle renders the article it renders from source',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the studio site, whose /about renders its article from source —
      // the control that proves the page config is right
      const project = await writeStudioProject()
      try {
        const source = await startCliWithConfigFile(project.configPath, { port: 0 })
        try {
          const fromSource = await fetch(`${source.url}/about`)
          expect(fromSource.status).toBe(200)
          expect(await fromSource.text()).toContain('restores oak and walnut furniture')
        } finally {
          await source.cleanup()
        }

        // AND: the same project bundled, and the archive unpacked the way a
        // host unpacks it
        const archivePath = await bundleOrFail(project, 'studio.tar.gz')
        const configPath = await extractBundle(archivePath, join(project.scratch, 'rev-485'))

        // WHEN: the host starts the unpacked config and a visitor opens /about
        const server = await startCliWithConfigFile(configPath, { port: 0 })
        try {
          const response = await fetch(`${server.url}/about`)

          // THEN: the article is there — not the page chrome around an empty body
          expect(response.status).toBe(200)
          expect(await response.text()).toContain('restores oak and walnut furniture')
        } finally {
          await server.cleanup()
        }
      } finally {
        await rm(project.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-BUNDLE-023: a markdown source.file that is absolute or outside the config directory is refused by name, and nothing is written; a source.file inside the app that is not markdown is neither packed nor refused',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: folders beside the project holding real files — so a refusal is
      // about where the file is, never that it is missing
      const scratch = await mkdtemp(join(tmpdir(), 'sovrium-bundle-source-'))
      const projectDir = join(scratch, 'atelier-studio')
      const sharedAbout = join(scratch, 'shared-pages', 'about.md')
      await writeFiles(scratch, {
        'shared-pages/about.md': ABOUT_MARKDOWN,
        'atelier-studio/embeds/booking-widget.html': BOOKING_WIDGET_HTML,
        'atelier-studio/App.json': '<div>Kept in a file named like a config by mistake.</div>\n',
      })
      const refused: readonly {
        readonly name: string
        readonly file: string
        readonly named: string
      }[] = [
        { name: 'absolute', file: sharedAbout, named: sharedAbout },
        { name: 'parent', file: '../shared-pages/about.md', named: 'shared-pages' },
      ]
      // A source.file that is not markdown is read by no renderer, so a bundle
      // has nothing to carry when it lies in the app — App.json included, which
      // no .md path can land on
      const ignored: readonly { readonly name: string; readonly file: string }[] = [
        { name: 'html', file: 'embeds/booking-widget.html' },
        { name: 'config-entry', file: 'App.json' },
      ]
      try {
        for (const config of refused) {
          const configPath = join(projectDir, `${config.name}.yaml`)
          await writeFile(configPath, studioAboutConfig(config.file))

          // WHEN: the developer bundles a page whose markdown lies outside
          const archivePath = join(scratch, `${config.name}.tar.gz`)
          const bundle = await captureCliCommand('bundle', [configPath, '--output', archivePath])

          // THEN: refused, naming the outside path, and no archive exists
          expect(bundle.exitCode, config.name).toBe(1)
          expect(`${bundle.stdout}\n${bundle.stderr}`, config.name).toContain(config.named)
          expect(await exists(archivePath), config.name).toBe(false)
        }

        for (const config of ignored) {
          const configPath = join(projectDir, `${config.name}.yaml`)
          await writeFile(configPath, studioAboutConfig(config.file))

          // WHEN: the developer bundles a page whose source.file is not markdown
          const archivePath = join(scratch, `${config.name}.tar.gz`)
          const bundle = await captureCliCommand('bundle', [configPath, '--output', archivePath])

          // THEN: the bundle is written and carries the config alone
          expect(bundle.exitCode, `${config.name}: ${bundle.stdout}\n${bundle.stderr}`).toBe(0)
          const entries = await readArchive(archivePath)
          expect([...entries.keys()].sort(), config.name).toEqual([
            'manifest.json',
            'project/app.json',
          ])
        }
      } finally {
        await rm(scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-BUNDLE-024: a source.file also read by another page — through source.file, markdown.file or contentDir — or declared under assets, travels as a single entry',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the studio site where every source.file is also reached another
      // way: /about and /fr/about share content/about.md, /intro reads the
      // article the docs contentDir matches, /notes reads the file the
      // changelog's markdown.file names, and /team reads a declared asset
      const project = await writePagesProject('atelier-studio', {
        'app.yaml': [
          'name: atelier-studio',
          'assets:',
          '  - { path: content/team.md, kind: text }',
          'pages:',
          '  - name: about',
          '    path: /about',
          '    components: []',
          '    source: { file: content/about.md }',
          '  - name: about-fr',
          '    path: /fr/about',
          '    components: []',
          '    source: { file: content/about.md }',
          '  - name: docs',
          '    path: /docs/:slug',
          '    components: []',
          '    contentDir: { directory: content/docs/en, slugFrom: filename }',
          '  - name: intro',
          '    path: /intro',
          '    components: []',
          '    source: { file: content/docs/en/intro.md }',
          '  - name: changelog',
          '    path: /changelog',
          '    rss: true',
          '    components: []',
          '    markdown: { file: content/changelog.md }',
          '  - name: notes',
          '    path: /notes',
          '    components: []',
          '    source: { file: content/changelog.md }',
          '  - name: team',
          '    path: /team',
          '    components: []',
          '    source: { file: content/team.md }',
          '',
        ].join('\n'),
        'content/about.md': ABOUT_MARKDOWN,
        'content/docs/en/intro.md': INTRO_ARTICLE,
        'content/changelog.md': CHANGELOG_MARKDOWN,
        'content/team.md': '# The team\n\nCamille and Hugo, cabinet-makers since 2011.\n',
      })
      try {
        // WHEN: the developer bundles it
        const archivePath = await bundleOrFail(project, 'studio.tar.gz')

        // THEN: every content file is listed exactly once — two source.file
        // pages, a contentDir match, a markdown.file and an asset never
        // duplicate the file they share
        const entries = await readArchive(archivePath)
        expect(contentEntriesOf(entries)).toEqual([
          'project/content/about.md',
          'project/content/changelog.md',
          'project/content/docs/en/intro.md',
          'project/content/team.md',
        ])
        expectManifestMatchesArchive(entries)
      } finally {
        await rm(project.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-BUNDLE-025: a contentDir page with include started from an extracted bundle shows the sidebar it shows from source',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: the handbook with a sidebar, whose include '*.md' matches the
      // two top-level articles and leaves out the work in progress under drafts/
      // WHEN: the developer opens it from source, then the host starts the
      // same project from its unpacked bundle
      const { fromSource, fromBundle } = await observeBundle025Sidebars(page)

      // THEN: the source sidebar lists the two articles include matches, not the draft
      expect(fromSource).toEqual(['/docs/intro', '/docs/guide'])
      // AND: the bundle's sidebar is the one the source shows
      expect(fromBundle).toEqual(fromSource)
    }
  )

  test(
    'CLI-BUNDLE-026: a page whose markdown.file does not exist is warned about by page and path, the archive is still written without it, and an existing file or an empty contentDir prints no warning',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project with a page whose markdown.file is a typo, beside an existing file and an empty contentDir
      // WHEN: the developer bundles it
      // THEN: the missing file is warned about by page and path, the archive is still written, and nothing else warns
      await expectMissingMarkdownFileWarnedAndBundled()
    }
  )

  test(
    'CLI-BUNDLE-027: a CLAUDE.md and a PROMPT.md beside the config travel as project/CLAUDE.md and project/PROMPT.md, each listed with its sha256, and a project without them carries neither',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the Atelier CRM project turned into a starter: the brief an AI
      // reads first, and the first prompt the person gives it
      const project = await writeProject()
      const claudeMd = '# Atelier CRM\n\nA starter CRM for a furniture workshop. Edit app.yaml.\n'
      const promptMd = 'Add a "quotes" table linked to clients, with an amount and a status.\n'
      await writeFile(join(project.projectDir, 'CLAUDE.md'), claudeMd)
      await writeFile(join(project.projectDir, 'PROMPT.md'), promptMd)
      // AND: the same CRM without them
      const plain = await writeProject()
      try {
        // WHEN: the developer bundles both
        const entries = await readArchive(await bundleOrFail(project, 'starter.tar.gz'))
        const plainEntries = await readArchive(await bundleOrFail(plain, 'plain.tar.gz'))

        // THEN: the starter carries both files under project/, byte for byte,
        // each listed in the manifest with its size and sha256
        expect(textOf(entries, 'project/CLAUDE.md')).toBe(claudeMd)
        expect(textOf(entries, 'project/PROMPT.md')).toBe(promptMd)
        expectManifestMatchesArchive(entries)

        // AND: the project without them carries neither, and nothing else changed
        expect(plainEntries.has('project/CLAUDE.md')).toBe(false)
        expect(plainEntries.has('project/PROMPT.md')).toBe(false)
        expect([...entries.keys()].filter((path) => !path.endsWith('.md')).toSorted()).toEqual(
          [...plainEntries.keys()].toSorted()
        )
      } finally {
        await rm(project.scratch, { recursive: true, force: true })
        await rm(plain.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-BUNDLE-034: an AGENTS.md and a PRODUCT.md beside the config travel as project/AGENTS.md and project/PRODUCT.md, each listed with its sha256, and a project without them carries neither',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the Atelier CRM project in the portable layout: the brief every
      // AI tool reads, a CLAUDE.md that only imports it, and the business brief
      const project = await writeProject()
      const agentsMd =
        '# Atelier CRM\n\nA starter CRM for a furniture workshop. Read PRODUCT.md first.\n'
      const pointer = '@AGENTS.md\n\nThis project keeps its instructions in AGENTS.md.\n'
      const productMd =
        '# Atelier CRM\n\nWho it serves: a six-person furniture workshop quoting custom tables.\n'
      await writeFile(join(project.projectDir, 'AGENTS.md'), agentsMd)
      await writeFile(join(project.projectDir, 'CLAUDE.md'), pointer)
      await writeFile(join(project.projectDir, 'PRODUCT.md'), productMd)
      // AND: the same CRM without them
      const plain = await writeProject()
      try {
        // WHEN: the developer bundles both
        const entries = await readArchive(await bundleOrFail(project, 'portable.tar.gz'))
        const plainEntries = await readArchive(await bundleOrFail(plain, 'plain.tar.gz'))

        // THEN: the three notes travel under project/, byte for byte, each
        // listed in the manifest with its size and sha256
        expect(textOf(entries, 'project/AGENTS.md')).toBe(agentsMd)
        expect(textOf(entries, 'project/CLAUDE.md')).toBe(pointer)
        expect(textOf(entries, 'project/PRODUCT.md')).toBe(productMd)
        expectManifestMatchesArchive(entries)

        // AND: the project without them carries none, and nothing else changed
        for (const path of ['project/AGENTS.md', 'project/CLAUDE.md', 'project/PRODUCT.md']) {
          expect(plainEntries.has(path), path).toBe(false)
        }
        expect([...entries.keys()].filter((path) => !path.endsWith('.md')).toSorted()).toEqual(
          [...plainEntries.keys()].toSorted()
        )
      } finally {
        await rm(project.scratch, { recursive: true, force: true })
        await rm(plain.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-BUNDLE-028: manifest.json carries containsDemoData true when the archive carries seed/ and no containsDemoData true otherwise, with formatVersion still 1',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the Atelier CRM project with its seed/ demo data, and the same
      // project once its seed/ folder is removed
      const seeded = await writeProject()
      const unseeded = await writeProject()
      await rm(join(unseeded.projectDir, 'seed'), { recursive: true, force: true })
      try {
        // WHEN: the developer bundles both
        const seededManifest = manifestOf(
          await readArchive(await bundleOrFail(seeded, 'seeded.tar.gz'))
        )
        const unseededEntries = await readArchive(await bundleOrFail(unseeded, 'unseeded.tar.gz'))
        const unseededManifest = manifestOf(unseededEntries)

        // THEN: the seeded bundle says it includes demo data
        expect((seededManifest as unknown as Record<string, unknown>)['containsDemoData']).toBe(
          true
        )
        // AND: the other says nothing of the kind, and carries no seed/ entry
        expect(
          (unseededManifest as unknown as Record<string, unknown>)['containsDemoData']
        ).not.toBe(true)
        expect([...unseededEntries.keys()].some((path) => path.startsWith('seed/'))).toBe(false)
        // AND: the field is optional, so the format version does not move
        expect(seededManifest.formatVersion).toBe(1)
        expect(unseededManifest.formatVersion).toBe(1)
      } finally {
        await rm(seeded.scratch, { recursive: true, force: true })
        await rm(unseeded.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-BUNDLE-029: a contentDir page whose directory does not exist is warned about by page index and directory, and the archive is still written',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a French docs page whose directory has not been created
      const project = await writePagesProject('atelier-handbook', {
        'app.yaml': [
          'name: atelier-handbook',
          'pages:',
          '  - name: docs-fr',
          '    path: /fr/docs/:slug',
          '    components: []',
          '    contentDir:',
          '      directory: content/docs/fr',
          '      slugFrom: filename',
          '',
        ].join('\n'),
      })
      try {
        // WHEN: the developer bundles it
        const archivePath = join(project.scratch, 'handbook-fr.tar.gz')
        const bundle = await captureCliCommand('bundle', [
          project.configPath,
          '--output',
          archivePath,
        ])
        const output = `${bundle.stdout}\n${bundle.stderr}`

        // THEN: the bundle succeeds and the archive is written
        expect(bundle.exitCode, output).toBe(0)
        expect(await exists(archivePath), output).toBe(true)

        // AND: one line warns, naming the page by its index and the directory
        const warnings = output.split('\n').filter((line) => line.includes('content/docs/fr'))
        expect(warnings, `no single line names the missing directory:\n${output}`).toHaveLength(1)
        expect(warnings[0]).toContain('pages[0].contentDir.directory')
        expect(warnings[0]).toMatch(/does not exist/)
      } finally {
        await rm(project.scratch, { recursive: true, force: true })
      }
    }
  )

  // ==========================================================================
  // Shared folders (CLI-BUNDLE-030..033). An app lists, under `sharedFolders`,
  // the folders outside its own that it may read. The bundle inlines their
  // config, flattens their public files into `public/`, drops the key, and
  // still refuses every other outside file.
  // ==========================================================================

  test(
    'CLI-BUNDLE-030: a bundle of an app listing a shared folder inlines its config, carries no sharedFolders and no shared file, keeps formatVersion 1, and is reproducible',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the crm app of a monorepo, listing the brand kit and the shared
      //        config, reading its design and its footer template from them
      const repo = await writeSharedMonorepo({})

      try {
        // WHEN: the developer bundles it twice
        const first = await bundleOrFail(repo, 'crm-1.tar.gz')
        const second = await bundleOrFail(repo, 'crm-2.tar.gz')
        const entries = await readArchive(first)
        const manifest = manifestOf(entries)
        const config = JSON.parse(textOf(entries, 'project/app.json')) as Record<string, unknown>

        // THEN: the shared design and template are inlined into project/app.json
        expect(config['design']).toEqual({ colors: { primary: '#1d4ed8', accent: '#f59e0b' } })
        expect(JSON.stringify(config['components'])).toContain('Northwind Traders, since 1998')

        // AND: project/app.json carries no sharedFolders, so nothing in the
        //      archive points outside it
        expect(config).not.toHaveProperty('sharedFolders')

        // AND: no shared config file travels as a file, and every entry sits
        //      under the three roots a host knows
        const paths = manifest.entries.map((entry) => entry.path)
        expect(paths.filter((path) => path.endsWith('.yaml'))).toEqual([])
        for (const path of paths) expect(path).toMatch(/^(project|public|seed)\//)
        expect(manifest.formatVersion).toBe(1)
        expectManifestMatchesArchive(entries)

        // AND: a second bundle of the same files holds the same config
        expect(manifestOf(await readArchive(second)).configHash).toBe(manifest.configHash)
      } finally {
        await rm(repo.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    "CLI-BUNDLE-031: a listed folder's public files travel under public/, the app's own file winning, and the unpacked bundle serves them with no shared folder present",
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: the crm app, whose brand kit ships a font and a favicon under
      //        `public/`, and whose own `public/` holds its own favicon
      const repo = await writeSharedMonorepo({
        'brand-kit/public/brand/fonts/inter.woff2': SHARED_FONT_BYTES,
        'brand-kit/public/favicon.ico': 'brand-kit favicon',
        'apps/crm/public/favicon.ico': 'crm favicon',
      })

      try {
        // WHEN: the developer bundles it
        const archivePath = await bundleOrFail(repo, 'crm.tar.gz')
        const entries = await readArchive(archivePath)

        // THEN: the kit's font travels under public/, and the favicon entry is the app's
        expect(textOf(entries, 'public/brand/fonts/inter.woff2')).toBe(SHARED_FONT_BYTES)
        expect(textOf(entries, 'public/favicon.ico')).toBe('crm favicon')
        expectManifestMatchesArchive(entries)

        // WHEN: the host unpacks it far from the monorepo, which is then removed
        const host = await mkdtemp(join(tmpdir(), 'sovrium-bundle-host-'))
        const configPath = await extractBundle(archivePath, join(host, 'rev-12'))
        await rm(repo.scratch, { recursive: true, force: true })
        const server = await startCliWithConfigFile(configPath, { port: 0 })
        try {
          // THEN: the font is served from the bundle's own public/
          const font = await fetch(`${server.url}/brand/fonts/inter.woff2`)
          expect(font.status).toBe(200)
          expect(await font.text()).toBe(SHARED_FONT_BYTES)

          // AND: the home page renders the shared footer template
          await page.goto(server.url)
          await expect(page.locator('[data-testid="component-brand-footer"]')).toHaveText(
            'Northwind Traders, since 1998'
          )
        } finally {
          await server.cleanup()
          await rm(host, { recursive: true, force: true })
        }
      } finally {
        await rm(repo.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-BUNDLE-032: a $ref outside the app and every listed folder is refused by name, and nothing is written',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the crm app listing the brand kit, whose connections come from
      //        a `drafts/` folder it does not list
      const repo = await writeSharedMonorepo({
        'drafts/connections.yaml': [
          '- name: billing',
          '  type: bearer',
          '  props:',
          '    token: $env.CRM_SYNC_TOKEN',
          '',
        ].join('\n'),
      })
      await writeFile(
        repo.configPath,
        sharedCrmConfig(['connections:', '  $ref: ../../drafts/connections.yaml'])
      )
      const archivePath = join(repo.scratch, 'crm.tar.gz')

      try {
        // WHEN: the developer bundles it
        const bundle = await captureCliCommand('bundle', [repo.configPath, '--output', archivePath])

        // THEN: it is refused, the unlisted file is named, and nothing is written
        expect(bundle.exitCode).toBe(1)
        expect(`${bundle.stdout}\n${bundle.stderr}`).toContain(
          join(repo.root, 'drafts', 'connections.yaml')
        )
        expect(await exists(archivePath)).toBe(false)
      } finally {
        await rm(repo.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    "CLI-BUNDLE-033: a page defined in a shared file reads its markdown.file from the app's folder, and a markdown.file into a listed folder is refused by name",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a terms page defined once in the shared folder, naming
      //        `content/terms.md`, and the crm app holding its own terms there
      const repo = await writeSharedMonorepo({
        'shared/pages/terms.yaml': [
          'name: terms',
          'path: /terms',
          'components: []',
          'markdown:',
          '  file: content/terms.md',
          '',
        ].join('\n'),
        'shared/content/terms.md': '# Northwind group terms\n',
        'apps/crm/content/terms.md': '# CRM terms of service\n',
      })
      await writeFile(
        repo.configPath,
        sharedCrmConfig(['pages:', '  - $ref: ../../shared/pages/terms.yaml'])
      )

      try {
        // WHEN: the developer bundles it
        const archivePath = await bundleOrFail(repo, 'crm.tar.gz')
        const entries = await readArchive(archivePath)

        // THEN: the app's own terms travel as project/content/terms.md, and the
        //       shared folder's file of the same name does not travel
        expect(textOf(entries, 'project/content/terms.md')).toBe('# CRM terms of service\n')
        expect(
          [...entries.values()].some((bytes) =>
            new TextDecoder().decode(bytes).includes('Northwind group terms')
          )
        ).toBe(false)

        // WHEN: a page reads its markdown from inside the listed shared folder
        const outsidePath = join(repo.appDir, 'outside.yaml')
        await writeFile(
          outsidePath,
          sharedCrmConfig([
            'pages:',
            '  - name: terms',
            '    path: /terms',
            '    components: []',
            "    markdown: { file: '../../shared/content/terms.md' }",
          ])
        )
        const refusedPath = join(repo.scratch, 'outside.tar.gz')
        const refused = await captureCliCommand('bundle', [outsidePath, '--output', refusedPath])

        // THEN: it is refused by name, as before: a file read by path stays in the app
        expect(refused.exitCode).toBe(1)
        expect(`${refused.stdout}\n${refused.stderr}`).toContain('../../shared/content/terms.md')
        expect(await exists(refusedPath)).toBe(false)
      } finally {
        await rm(repo.scratch, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-BUNDLE-035: the environment files under public/ and seed/ are left out of the archive and named, in any folder and letter case, while an example and every other file travel',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project with environment files under public/ and seed/, and an example
      // WHEN: the developer bundles it
      // THEN: the archive holds every file but them, and the output names each one
      await expectEnvironmentFilesLeftOutOfBundle()
    }
  )

  test(
    'CLI-BUNDLE-036: a version control folder under public/ is left out of the archive and named with the reason, in any folder and letter case, while every other file travels',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a project whose public/ holds a .git folder and a .git file
      // WHEN: the developer bundles it
      // THEN: the archive holds every other file, and the output names both
      await expectVersionControlFoldersNotBundled()
    }
  )

  test(
    'CLI-BUNDLE-037: a declared asset that is a link is judged by the file it leads to: one that leads to an environment file, a data directory or a version control folder is refused by name, and one that leads to an ordinary file of the project travels',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a project whose one asset is a link
      // WHEN: the developer bundles it, the link leading to files a bundle never carries, then to an ordinary one
      // THEN: the first ones are refused by the asset's name with nothing written, and the last one travels
      await expectLinkedAssetJudgedByItsRealPlace()
    }
  )

  test(
    "CLI-BUNDLE-038: a server's own files are left out of the archive and named wherever its settings put them under public/ or seed/, from the environment or the .env, while every other file there travels",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: a data folder or a database file under public/ or seed/, set in the environment or in the .env
      // WHEN: the developer bundles the app
      // THEN: the archive holds every file but the server's own, and the output names those
      await expectServerFilesLeftOutWhereverTheyAre()
    }
  )

  test(
    'CLI-BUNDLE-039: the uploads folder is left out of the archive and named once when it is under public/, and an asset or a page that names a file of it is refused by name',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)
      // GIVEN: an app whose uploads are in public/uploads, and two that name an upload
      // WHEN: the developer bundles each
      // THEN: the first travels without its uploads, and the two others are refused by name
      await expectUploadsNeverBundled()
    }
  )

  test(
    'CLI-BUNDLE-040: a bundle is refused when the uploads folder is public/ or seed/ itself, naming STORAGE_LOCAL_DIRECTORY, and nothing is written',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: an app whose uploads go to public/ itself, or to seed/
      // WHEN: the developer bundles it
      // THEN: it is refused by naming the setting, and a folder that only holds public/ changes nothing
      await expectUploadsMixedWithTheSiteRefused()
    }
  )

  test(
    'CLI-BUNDLE-REGRESSION: a developer bundles an app, and every refusal holds',
    { tag: ['@regression', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: the Atelier CRM project
      const project = await writeProject()
      const outDir = join(project.scratch, 'out')
      await mkdir(outDir)
      try {
        await test.step('CLI-BUNDLE-001: the archive holds the resolved config, public/ and seed/, all checksummed', async () => {
          const archivePath = join(project.scratch, 'atelier.tar.gz')
          const bundle = await captureCliCommand('bundle', [
            project.configPath,
            '--output',
            archivePath,
          ])
          expect(bundle.exitCode).toBe(0)
          const entries = await readArchive(archivePath)
          expect(manifestOf(entries).format).toBe('sovrium-bundle')
          expect(manifestOf(entries).engine.minVersion).toBe(ENGINE_VERSION)
          expect(JSON.parse(textOf(entries, 'project/app.json'))).toEqual(RESOLVED_CONFIG)
          expect(entries.has('public/robots.txt')).toBe(true)
          expect(entries.has('seed/clients.yaml')).toBe(true)
          expectManifestMatchesArchive(entries)
          for (const bytes of entries.values()) {
            expect(Buffer.from(bytes).includes(ENV_FILE_SECRET)).toBe(false)
          }
        })

        await test.step('CLI-BUNDLE-005: without --output a dated archive lands in the current directory', async () => {
          const bundle = await captureCliCommand('bundle', [project.configPath], { cwd: outDir })
          expect(bundle.exitCode).toBe(0)
          const written = await readdir(outDir)
          expect(written).toHaveLength(1)
          expect(written[0]).toMatch(/^sovrium-bundle-atelier-crm-\d{8}-\d{6}\.tar\.gz$/)
          await rm(join(outDir, written[0] ?? ''))
        })

        await test.step('CLI-BUNDLE-006: SOVRIUM_PUBLIC_DIR=none leaves the static files out', async () => {
          const without = join(project.scratch, 'without.tar.gz')
          const bundle = await captureCliCommand(
            'bundle',
            [project.configPath, '--output', without],
            {
              env: { SOVRIUM_PUBLIC_DIR: 'none' },
            }
          )
          expect(bundle.exitCode).toBe(0)
          const entries = await readArchive(without)
          expect([...entries.keys()].some((p) => p.startsWith('public/'))).toBe(false)
        })

        await test.step('CLI-BUNDLE-007: an extracted bundle serves its public/ files by default', async () => {
          const archivePath = join(project.scratch, 'served.tar.gz')
          const bundle = await captureCliCommand('bundle', [
            project.configPath,
            '--output',
            archivePath,
          ])
          expect(bundle.exitCode).toBe(0)
          const configPath = await extractBundle(archivePath, join(project.scratch, 'rev-1'))
          const server = await startCliWithConfigFile(configPath, { port: 0, env: BOOT_ENV })
          try {
            const response = await fetch(`${server.url}/css/site.css`)
            expect(response.status).toBe(200)
            expect(await response.text()).toBe(SITE_CSS)
          } finally {
            await server.cleanup()
          }
        })

        await test.step('CLI-BUNDLE-008: SOVRIUM_PUBLIC_DIR=none still serves nothing from an extracted bundle', async () => {
          const configPath = join(project.scratch, 'rev-1', 'project', 'app.json')
          const server = await startCliWithConfigFile(configPath, {
            port: 0,
            env: { ...BOOT_ENV, SOVRIUM_PUBLIC_DIR: 'none' },
          })
          try {
            expect((await fetch(`${server.url}/api/health`)).status).toBe(200)
            expect((await fetch(`${server.url}/css/site.css`)).status).toBe(404)
          } finally {
            await server.cleanup()
          }
        })

        await test.step('CLI-BUNDLE-002: a TypeScript config is bundled as JSON', async () => {
          const tsConfig = join(project.projectDir, 'app.ts')
          await writeFile(
            tsConfig,
            "export default { name: 'atelier-crm', tables: [{ id: 1, name: 'clients', fields: [{ id: 1, name: 'name', type: 'single-line-text' }] }] }\n"
          )
          const archivePath = join(project.scratch, 'ts.tar.gz')
          const bundle = await captureCliCommand('bundle', [tsConfig, '--output', archivePath])
          expect(bundle.exitCode).toBe(0)
          const entries = await readArchive(archivePath)
          expect(JSON.parse(textOf(entries, 'project/app.json')).name).toBe('atelier-crm')
          expect([...entries.keys()].some((path) => path.endsWith('.ts'))).toBe(false)
          await rm(tsConfig)
        })

        await test.step('CLI-BUNDLE-004: a $ref outside the config directory is refused', async () => {
          const sharedDir = join(project.scratch, 'shared')
          await mkdir(sharedDir)
          await writeFile(join(sharedDir, 'tables.yaml'), TABLES_YAML)
          const outsideConfig = join(project.projectDir, 'outside.yaml')
          await writeFile(
            outsideConfig,
            APP_YAML.replace('./config/tables.yaml', '../shared/tables.yaml')
          )
          const archivePath = join(project.scratch, 'outside.tar.gz')
          const bundle = await captureCliCommand('bundle', [outsideConfig, '--output', archivePath])
          expect(bundle.exitCode).toBe(1)
          expect(`${bundle.stdout}\n${bundle.stderr}`).toContain(join(sharedDir, 'tables.yaml'))
          expect(await exists(archivePath)).toBe(false)
          await rm(outsideConfig)
        })

        await test.step('CLI-BUNDLE-003: an invalid config is refused with the validate report and nothing written', async () => {
          await writeFile(
            join(project.projectDir, 'config', 'tables.yaml'),
            TABLES_YAML.replace('type: single-line-text', 'type: single-line-txt')
          )
          const bundle = await captureCliCommand('bundle', [project.configPath], { cwd: outDir })
          expect(bundle.exitCode).toBe(1)
          expect(`${bundle.stdout}\n${bundle.stderr}`).toContain(
            'Unknown field type "single-line-txt" in field "name"'
          )
          expect(await readdir(outDir)).toEqual([])
        })

        await test.step('CLI-BUNDLE-011: a declared asset whose file is missing is refused by name', async () => {
          const assets = await writeAssetsProject()
          await rm(join(assets.projectDir, 'templates', 'hello.html'))
          try {
            const archivePath = join(assets.scratch, 'missing.tar.gz')
            const bundle = await captureCliCommand('bundle', [
              assets.configPath,
              '--output',
              archivePath,
            ])
            expect(bundle.exitCode).toBe(1)
            expect(`${bundle.stdout}\n${bundle.stderr}`).toContain('templates/hello.html')
            expect(await exists(archivePath)).toBe(false)
          } finally {
            await rm(assets.scratch, { recursive: true, force: true })
          }
        })

        await test.step('CLI-BUNDLE-018: a contentDir directory that does not exist yet is accepted and carries no file', async () => {
          const pages = await writePagesProject('atelier-handbook', {
            'app.yaml':
              'name: atelier-handbook\npages:\n  - name: docs-fr\n    path: /fr/docs/:slug\n    components: []\n    contentDir: { directory: content/docs/fr, slugFrom: filename }\n',
          })
          try {
            const entries = await readArchive(await bundleOrFail(pages, 'handbook-fr.tar.gz'))
            expect([...entries.keys()].sort()).toEqual(['manifest.json', 'project/app.json'])
          } finally {
            await rm(pages.scratch, { recursive: true, force: true })
          }
        })

        // ── The handbook: pages that read markdown from disk, through a $ref —
        // plus an About page reading content/about.md through source.file alone
        const handbook = await writeHandbookProject()
        await writeFiles(handbook.projectDir, {
          'config/pages.yaml': `${CONTENT_PAGES_YAML}- name: about\n  path: /about\n  components: []\n  source: { file: content/about.md }\n`,
          'content/about.md': ABOUT_MARKDOWN,
        })
        try {
          const handbookArchive = await bundleOrFail(handbook, 'handbook.tar.gz')
          const handbookEntries = await readArchive(handbookArchive)

          await test.step('CLI-BUNDLE-012: the contentDir article travels as project/content/docs/en/intro.md with its sha256', async () => {
            expect(textOf(handbookEntries, 'project/content/docs/en/intro.md')).toBe(INTRO_ARTICLE)
            expect(handbookEntries.has('project/config/pages.yaml')).toBe(false)
            expectManifestMatchesArchive(handbookEntries)
          })

          await test.step('CLI-BUNDLE-014: the markdown.file travels as project/content/changelog.md with its sha256', async () => {
            const listed = manifestOf(handbookEntries).entries.find(
              (entry) => entry.path === 'project/content/changelog.md'
            )
            expect(listed?.sha256).toBe(sha256(new TextEncoder().encode(CHANGELOG_MARKDOWN)))
          })

          // 013 and 015 share one boot of the unpacked handbook
          const unpacked = await extractBundle(handbookArchive, join(handbook.scratch, 'rev'))
          const server = await startCliWithConfigFile(unpacked, { port: 0 })
          try {
            await test.step('CLI-BUNDLE-013: the unpacked handbook renders the article it renders from source', async () => {
              const article = await fetch(`${server.url}/docs/intro`)
              expect(article.status).toBe(200)
              expect(await article.text()).toContain('quotes, schedules and invoices')
            })

            await test.step('CLI-BUNDLE-015: the unpacked handbook serves its /feed.xml, one item per release', async () => {
              const feed = await fetch(`${server.url}/feed.xml`)
              expect(feed.status).toBe(200)
              expect((await feed.text()).match(/<item>/g) ?? []).toHaveLength(2)
            })

            await test.step('CLI-BUNDLE-022: the unpacked handbook renders the source.file About article', async () => {
              const about = await fetch(`${server.url}/about`)
              expect(about.status).toBe(200)
              expect(await about.text()).toContain('restores oak and walnut furniture')
            })
          } finally {
            await server.cleanup()
          }
        } finally {
          await rm(handbook.scratch, { recursive: true, force: true })
        }

        await test.step('CLI-BUNDLE-016: only the files the include matches are packed, nested paths kept', async () => {
          const site = await writePagesProject('atelier-site', {
            'app.yaml':
              "name: atelier-site\npages:\n  - name: guides\n    path: /guides/:path*\n    components: []\n    contentDir: { directory: content/guides, slugFrom: filepath }\n  - name: blog\n    path: /blog/:slug\n    components: []\n    contentDir: { directory: content/blog, slugFrom: filename, include: '*.md' }\n",
            'content/guides/deploy/scaleway.md': '# Deploy on Scaleway\n',
            'content/guides/deploy/notes.txt': 'Not markdown.\n',
            'content/blog/launch.md': '# We are live\n',
            'content/blog/archive/2025-retrospective.md': '# 2025 in review\n',
          })
          try {
            const entries = await readArchive(await bundleOrFail(site, 'site.tar.gz'))
            expect(contentEntriesOf(entries)).toEqual([
              'project/content/blog/launch.md',
              'project/content/guides/deploy/scaleway.md',
            ])
          } finally {
            await rm(site.scratch, { recursive: true, force: true })
          }
        })

        await test.step('CLI-BUNDLE-017: a ../ contentDir.directory is refused by name and nothing is written', async () => {
          await writeFiles(project.scratch, { 'shared-docs/intro.md': INTRO_ARTICLE })
          const outsidePages = join(project.projectDir, 'outside-pages.yaml')
          await writeFile(
            outsidePages,
            "name: atelier-handbook\npages:\n  - name: docs\n    path: /docs/:slug\n    components: []\n    contentDir: { directory: '../shared-docs', slugFrom: filename }\n"
          )
          const archivePath = join(project.scratch, 'outside-pages.tar.gz')
          const bundle = await captureCliCommand('bundle', [outsidePages, '--output', archivePath])
          expect(bundle.exitCode).toBe(1)
          expect(`${bundle.stdout}\n${bundle.stderr}`).toContain('shared-docs')
          expect(await exists(archivePath)).toBe(false)
          await rm(outsidePages)
        })

        await test.step('CLI-BUNDLE-019: a file read by two pages and declared under assets travels once', async () => {
          const shared = await writePagesProject('atelier-handbook', {
            'app.yaml':
              'name: atelier-handbook\nassets:\n  - { path: content/docs/en/intro.md, kind: text }\npages:\n  - name: docs\n    path: /docs/:slug\n    components: []\n    contentDir: { directory: content/docs/en, slugFrom: filename }\n  - name: handbook\n    path: /handbook/:slug\n    components: []\n    contentDir: { directory: content/docs/en, slugFrom: filename }\n',
            'content/docs/en/intro.md': INTRO_ARTICLE,
          })
          try {
            const entries = await readArchive(await bundleOrFail(shared, 'shared.tar.gz'))
            expect(contentEntriesOf(entries)).toEqual(['project/content/docs/en/intro.md'])
            expectManifestMatchesArchive(entries)
          } finally {
            await rm(shared.scratch, { recursive: true, force: true })
          }
        })

        await test.step('CLI-BUNDLE-020: a page file that would land on project/app.json is refused by name', async () => {
          const clash = await writePagesProject('atelier-handbook', {
            'app.yaml':
              'name: atelier-handbook\npages:\n  - name: notes\n    path: /notes\n    components: []\n    markdown: { file: App.json }\n',
            'App.json': '# Notes\n',
          })
          try {
            const archivePath = join(clash.scratch, 'collision.tar.gz')
            const bundle = await captureCliCommand('bundle', [
              clash.configPath,
              '--output',
              archivePath,
            ])
            expect(bundle.exitCode).toBe(1)
            expect(`${bundle.stdout}\n${bundle.stderr}`).toContain('App.json')
            expect(await exists(archivePath)).toBe(false)
          } finally {
            await rm(clash.scratch, { recursive: true, force: true })
          }
        })

        await test.step('CLI-BUNDLE-021: a .md source.file travels as project/<file> in any case, an .html one never', async () => {
          const studio = await writeStudioProject()
          try {
            const entries = await readArchive(await bundleOrFail(studio, 'studio.tar.gz'))
            expect(contentEntriesOf(entries)).toEqual([
              'project/content/Legal.MD',
              'project/content/about.md',
            ])
            expect(textOf(entries, 'project/content/about.md')).toBe(ABOUT_MARKDOWN)
            expectManifestMatchesArchive(entries)
          } finally {
            await rm(studio.scratch, { recursive: true, force: true })
          }
        })

        await test.step('CLI-BUNDLE-023: a ../ markdown source.file is refused by name; a non-markdown one is neither packed nor refused', async () => {
          await writeFiles(project.scratch, {
            'shared-pages/about.md': ABOUT_MARKDOWN,
          })
          await writeFiles(project.projectDir, {
            'embeds/booking-widget.html': BOOKING_WIDGET_HTML,
          })
          const outsideAbout = join(project.projectDir, 'outside-about.yaml')
          await writeFile(outsideAbout, studioAboutConfig('../shared-pages/about.md'))
          const refusedArchive = join(project.scratch, 'outside-about.tar.gz')
          const refused = await captureCliCommand('bundle', [
            outsideAbout,
            '--output',
            refusedArchive,
          ])
          expect(refused.exitCode).toBe(1)
          expect(`${refused.stdout}\n${refused.stderr}`).toContain('shared-pages')
          expect(await exists(refusedArchive)).toBe(false)
          await writeFile(outsideAbout, studioAboutConfig('embeds/booking-widget.html'))
          const ignoredArchive = join(project.scratch, 'html-embed.tar.gz')
          const ignored = await captureCliCommand('bundle', [
            outsideAbout,
            '--output',
            ignoredArchive,
          ])
          expect(ignored.exitCode, `${ignored.stdout}\n${ignored.stderr}`).toBe(0)
          const ignoredEntries = [...(await readArchive(ignoredArchive)).keys()]
          expect(ignoredEntries.filter((path) => path.startsWith('project/'))).toEqual([
            'project/app.json',
          ])
          await rm(outsideAbout)
        })

        await test.step('CLI-BUNDLE-024: a source.file shared with another page, a markdown.file and an asset travels once', async () => {
          const shared = await writePagesProject('atelier-studio', {
            'app.yaml':
              'name: atelier-studio\nassets:\n  - { path: content/about.md, kind: text }\npages:\n  - name: about\n    path: /about\n    components: []\n    source: { file: content/about.md }\n  - name: about-fr\n    path: /fr/about\n    components: []\n    source: { file: content/about.md }\n  - name: changelog\n    path: /changelog\n    components: []\n    markdown: { file: content/about.md }\n',
            'content/about.md': ABOUT_MARKDOWN,
          })
          try {
            const entries = await readArchive(await bundleOrFail(shared, 'shared.tar.gz'))
            expect(contentEntriesOf(entries)).toEqual(['project/content/about.md'])
            expectManifestMatchesArchive(entries)
          } finally {
            await rm(shared.scratch, { recursive: true, force: true })
          }
        })

        await test.step('CLI-BUNDLE-025: a contentDir page with include shows the same sidebar from its unpacked bundle as from source', async () => {
          const { fromSource, fromBundle } = await observeBundle025Sidebars(page)
          expect(fromSource).toEqual(['/docs/intro', '/docs/guide'])
          expect(fromBundle).toEqual(fromSource)
        })

        await test.step('CLI-BUNDLE-026: a missing markdown.file is warned about by page and path, and the archive is written without it', async () => {
          await expectMissingMarkdownFileWarnedAndBundled()
        })

        await test.step('CLI-BUNDLE-029: a contentDir page whose directory does not exist is warned about by page index and directory, and the archive is still written', async () => {
          const handbook = await writePagesProject('atelier-handbook', {
            'app.yaml': [
              'name: atelier-handbook',
              'pages:',
              '  - name: docs-fr',
              '    path: /fr/docs/:slug',
              '    components: []',
              '    contentDir:',
              '      directory: content/docs/fr',
              '      slugFrom: filename',
              '',
            ].join('\n'),
          })
          try {
            const archivePath = join(handbook.scratch, 'handbook-fr.tar.gz')
            const bundle = await captureCliCommand('bundle', [
              handbook.configPath,
              '--output',
              archivePath,
            ])
            const output = `${bundle.stdout}\n${bundle.stderr}`
            expect(bundle.exitCode, output).toBe(0)
            expect(await exists(archivePath), output).toBe(true)
            const warnings = output.split('\n').filter((line) => line.includes('content/docs/fr'))
            expect(warnings, output).toHaveLength(1)
            expect(warnings[0]).toContain('pages[0].contentDir.directory')
            expect(warnings[0]).toMatch(/does not exist/)
          } finally {
            await rm(handbook.scratch, { recursive: true, force: true })
          }
        })

        await test.step('CLI-BUNDLE-035: the environment files under public/ and seed/ are left out of the archive and named, in any folder and letter case, while an example and every other file travel', async () => {
          await expectEnvironmentFilesLeftOutOfBundle()
        })

        await test.step('CLI-BUNDLE-036: a version control folder under public/ is left out of the archive and named with the reason, in any folder and letter case, while every other file travels', async () => {
          await expectVersionControlFoldersNotBundled()
        })

        await test.step('CLI-BUNDLE-037: a declared asset that is a link is judged by the file it leads to: one that leads to an environment file, a data directory or a version control folder is refused by name, and one that leads to an ordinary file of the project travels', async () => {
          await expectLinkedAssetJudgedByItsRealPlace()
        })

        await test.step("CLI-BUNDLE-038: a server's own files are left out of the archive and named wherever its settings put them under public/ or seed/, from the environment or the .env, while every other file there travels", async () => {
          await expectServerFilesLeftOutWhereverTheyAre()
        })

        await test.step('CLI-BUNDLE-039: the uploads folder is left out of the archive and named once when it is under public/, and an asset or a page that names a file of it is refused by name', async () => {
          await expectUploadsNeverBundled()
        })

        await test.step('CLI-BUNDLE-040: a bundle is refused when the uploads folder is public/ or seed/ itself, naming STORAGE_LOCAL_DIRECTORY, and nothing is written', async () => {
          await expectUploadsMixedWithTheSiteRefused()
        })

        await test.step('CLI-BUNDLE-030: a bundle of an app listing shared folders inlines their config and drops the list', async () => {
          const repo = await writeSharedMonorepo({})
          try {
            const entries = await readArchive(await bundleOrFail(repo, 'crm.tar.gz'))
            const config = JSON.parse(textOf(entries, 'project/app.json')) as Record<
              string,
              unknown
            >
            expect(config['design']).toEqual({ colors: { primary: '#1d4ed8', accent: '#f59e0b' } })
            expect(config).not.toHaveProperty('sharedFolders')
            const paths = manifestOf(entries).entries.map((entry) => entry.path)
            expect(paths.filter((path) => path.endsWith('.yaml'))).toEqual([])
          } finally {
            await rm(repo.scratch, { recursive: true, force: true })
          }
        })

        await test.step('CLI-BUNDLE-032: a $ref outside the app and every listed folder is refused by name', async () => {
          const repo = await writeSharedMonorepo({ 'drafts/connections.yaml': '[]\n' })
          await writeFile(
            repo.configPath,
            sharedCrmConfig(['connections:', '  $ref: ../../drafts/connections.yaml'])
          )
          const archivePath = join(repo.scratch, 'crm.tar.gz')
          try {
            const bundle = await captureCliCommand('bundle', [
              repo.configPath,
              '--output',
              archivePath,
            ])
            expect(bundle.exitCode).toBe(1)
            expect(`${bundle.stdout}\n${bundle.stderr}`).toContain(
              join(repo.root, 'drafts', 'connections.yaml')
            )
            expect(await exists(archivePath)).toBe(false)
          } finally {
            await rm(repo.scratch, { recursive: true, force: true })
          }
        })

        await test.step("CLI-BUNDLE-033: a shared page's markdown.file is read from the app's folder", async () => {
          const repo = await writeSharedMonorepo({
            'shared/pages/terms.yaml':
              'name: terms\npath: /terms\ncomponents: []\nmarkdown:\n  file: content/terms.md\n',
            'apps/crm/content/terms.md': '# CRM terms of service\n',
          })
          await writeFile(
            repo.configPath,
            sharedCrmConfig(['pages:', '  - $ref: ../../shared/pages/terms.yaml'])
          )
          try {
            const entries = await readArchive(await bundleOrFail(repo, 'crm.tar.gz'))
            expect(textOf(entries, 'project/content/terms.md')).toBe('# CRM terms of service\n')
          } finally {
            await rm(repo.scratch, { recursive: true, force: true })
          }
        })

        await test.step("CLI-BUNDLE-031: a listed folder's public files travel under public/, the app's own winning", async () => {
          const repo = await writeSharedMonorepo({
            'brand-kit/public/brand/fonts/inter.woff2': SHARED_FONT_BYTES,
            'brand-kit/public/favicon.ico': 'brand-kit favicon',
            'apps/crm/public/favicon.ico': 'crm favicon',
          })
          try {
            const entries = await readArchive(await bundleOrFail(repo, 'crm.tar.gz'))
            expect(textOf(entries, 'public/brand/fonts/inter.woff2')).toBe(SHARED_FONT_BYTES)
            expect(textOf(entries, 'public/favicon.ico')).toBe('crm favicon')
            expectManifestMatchesArchive(entries)
          } finally {
            await rm(repo.scratch, { recursive: true, force: true })
          }
        })

        // Earlier steps leave the shared project invalid on purpose: these two use a fresh one.
        const starter = await writeProject()
        try {
          await test.step('CLI-BUNDLE-027: a CLAUDE.md and a PROMPT.md beside the config travel under project/, checksummed', async () => {
            const claudeMd =
              '# Atelier CRM\n\nA starter CRM for a furniture workshop. Edit app.yaml.\n'
            const promptMd =
              'Add a "quotes" table linked to clients, with an amount and a status.\n'
            await writeFile(join(starter.projectDir, 'CLAUDE.md'), claudeMd)
            await writeFile(join(starter.projectDir, 'PROMPT.md'), promptMd)
            const entries = await readArchive(await bundleOrFail(starter, 'starter.tar.gz'))
            expect(textOf(entries, 'project/CLAUDE.md')).toBe(claudeMd)
            expect(textOf(entries, 'project/PROMPT.md')).toBe(promptMd)
            expectManifestMatchesArchive(entries)
          })

          await test.step('CLI-BUNDLE-034: an AGENTS.md and a PRODUCT.md beside the config travel as project/AGENTS.md and project/PRODUCT.md, each listed with its sha256, and a project without them carries neither', async () => {
            // GIVEN: the Atelier CRM project in the portable layout: the brief every
            // AI tool reads, a CLAUDE.md that only imports it, and the business brief
            const project = await writeProject()
            const agentsMd =
              '# Atelier CRM\n\nA starter CRM for a furniture workshop. Read PRODUCT.md first.\n'
            const pointer = '@AGENTS.md\n\nThis project keeps its instructions in AGENTS.md.\n'
            const productMd =
              '# Atelier CRM\n\nWho it serves: a six-person furniture workshop quoting custom tables.\n'
            await writeFile(join(project.projectDir, 'AGENTS.md'), agentsMd)
            await writeFile(join(project.projectDir, 'CLAUDE.md'), pointer)
            await writeFile(join(project.projectDir, 'PRODUCT.md'), productMd)
            // AND: the same CRM without them
            const plain = await writeProject()
            try {
              // WHEN: the developer bundles both
              const entries = await readArchive(await bundleOrFail(project, 'portable.tar.gz'))
              const plainEntries = await readArchive(await bundleOrFail(plain, 'plain.tar.gz'))

              // THEN: the three notes travel under project/, byte for byte, each
              // listed in the manifest with its size and sha256
              expect(textOf(entries, 'project/AGENTS.md')).toBe(agentsMd)
              expect(textOf(entries, 'project/CLAUDE.md')).toBe(pointer)
              expect(textOf(entries, 'project/PRODUCT.md')).toBe(productMd)
              expectManifestMatchesArchive(entries)

              // AND: the project without them carries none, and nothing else changed
              for (const path of ['project/AGENTS.md', 'project/CLAUDE.md', 'project/PRODUCT.md']) {
                expect(plainEntries.has(path), path).toBe(false)
              }
              expect(
                [...entries.keys()].filter((path) => !path.endsWith('.md')).toSorted()
              ).toEqual([...plainEntries.keys()].toSorted())
            } finally {
              await rm(project.scratch, { recursive: true, force: true })
              await rm(plain.scratch, { recursive: true, force: true })
            }
          })

          await test.step('CLI-BUNDLE-028: containsDemoData is true with seed/ and absent without it, formatVersion still 1', async () => {
            const seeded = manifestOf(
              await readArchive(await bundleOrFail(starter, 'seeded.tar.gz'))
            )
            expect((seeded as unknown as Record<string, unknown>)['containsDemoData']).toBe(true)
            expect(seeded.formatVersion).toBe(1)
            await rm(join(starter.projectDir, 'seed'), { recursive: true, force: true })
            const entries = await readArchive(await bundleOrFail(starter, 'unseeded.tar.gz'))
            expect(
              (manifestOf(entries) as unknown as Record<string, unknown>)['containsDemoData']
            ).not.toBe(true)
            expect([...entries.keys()].some((path) => path.startsWith('seed/'))).toBe(false)
            expect(manifestOf(entries).formatVersion).toBe(1)
          })
        } finally {
          await rm(starter.scratch, { recursive: true, force: true })
        }

        // ── A project with private assets
        const assets = await writeAssetsProject()
        const assetsArchive = join(assets.scratch, 'assets.tar.gz')
        try {
          await test.step('CLI-BUNDLE-REGRESSION-2: a developer bundles an app with private assets, and the unpacked bundle boots with them — CLI-BUNDLE-009: the asset travels as project/templates/hello.html with its sha256', async () => {
            const bundle = await captureCliCommand('bundle', [
              assets.configPath,
              '--output',
              assetsArchive,
            ])
            expect(bundle.exitCode, `${bundle.stdout}\n${bundle.stderr}`).toBe(0)
            const entries = await readArchive(assetsArchive)
            expect(textOf(entries, 'project/templates/hello.html')).toBe(HELLO_TEMPLATE)
            expectManifestMatchesArchive(entries)
          })

          await test.step('CLI-BUNDLE-010: the unpacked bundle validates and boots', async () => {
            const configPath = await extractBundle(assetsArchive, join(assets.scratch, 'rev-57'))
            const validation = await captureCliCommand('validate', [configPath])
            expect(validation.exitCode, `${validation.stdout}\n${validation.stderr}`).toBe(0)
            const server = await startCliWithConfigFile(configPath, { port: 0 })
            try {
              expect((await fetch(`${server.url}/api/health`)).status).toBe(200)
            } finally {
              await server.cleanup()
            }
          })
        } finally {
          await rm(assets.scratch, { recursive: true, force: true })
        }
      } finally {
        await rm(project.scratch, { recursive: true, force: true })
      }
    }
  )
})
