/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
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
import { dirname, join, relative, sep } from 'node:path'
import { test, expect } from '@playwright/test'
import { captureCliCommand, startCliWithConfigFile } from '@/specs/fixtures/cli'
import {
  boardOf,
  editFigmaPage,
  expectPageReport,
  expectPagesExport,
  figmaPagePath,
  importPages,
  layerOf,
  parentListOf,
  reportPage,
} from './_design-system-pages'
import { defaultBoardOf } from './_design-system-pages-console'
import type { DesignSystemImportReport } from '@/domain/models/app/design/adapters/import/design-import-report'

/**
 * E2E Tests for Multi-File YAML Configuration with $ref
 *
 * Source: docs/user-stories/as-developer/cli/multi-file-config.md
 */

// ─── A config written one file per page, for the write-through criteria ─────

/** The menu intro, a literal of config/pages/menu.yaml. */
const MENU_INTRO = 'Sourdough, rye and croissants every day.'

/** The home tagline, which the page takes from `$t:home.tagline`. */
const HOME_TAGLINE = 'Bread baked before sunrise.'

/** The opening hours, the content of a fragment both pages include. */
const OPENING_HOURS = 'Open daily from 7 am to 2 pm.'

/**
 * The Corner Bakery, split the way the manual suggests past a starter: one
 * file per page, the `design` and the English copy in their own files, the
 * light colours in a JSON file the design includes, and an opening-hours
 * fragment both pages include. Every file carries a comment, so a write that
 * re-laid one out would show.
 */
const bakeryFiles = (hoursRef: string): Readonly<Record<string, string>> => ({
  'app.yaml': [
    '# The Corner Bakery: one file per page',
    'name: corner-bakery',
    'languages:',
    '  default: en',
    '  supported:',
    '    - code: en',
    '      locale: en-US',
    '      label: English',
    '  translations:',
    '    en:',
    '      $ref: ./config/i18n/en.yaml',
    'design:',
    '  $ref: ./config/design.yaml',
    'pages:',
    '  - $ref: ./config/pages/home.yaml',
    '  - $ref: ./config/pages/menu.yaml',
    '',
  ].join('\n'),
  'config/design.yaml': [
    '# Brand colours, chosen with the sign painter',
    'colors:',
    '  $ref: ./colors.json',
    'darkColors:',
    "  primary: '#d9a27a'",
    '',
  ].join('\n'),
  'config/colors.json': [
    '{',
    '  "primary": "#8a4b2a",',
    '  "primary-foreground": "#ffffff",',
    '  "background": "#fffaf3"',
    '}',
    '',
  ].join('\n'),
  'config/i18n/en.yaml': ['# English copy', `home.tagline: ${HOME_TAGLINE}`, ''].join('\n'),
  'config/pages/home.yaml': [
    '# The landing page',
    'name: home',
    'path: /',
    'components:',
    '  - type: text',
    '    key: title',
    '    element: h1',
    '    content: The Corner Bakery',
    '  - type: text',
    '    key: tagline',
    '    element: p',
    '    content: $t:home.tagline',
    `  - $ref: ${hoursRef}`,
    '',
  ].join('\n'),
  'config/pages/menu.yaml': [
    '# What is on the counter today',
    'name: menu',
    'path: /menu',
    'components:',
    '  - type: text',
    '    key: intro',
    '    element: p',
    `    content: ${MENU_INTRO}`,
    '  - type: button',
    '    key: order-ahead',
    '    variant: outline',
    '    size: sm',
    '    children:',
    '      - Order ahead',
    `  - $ref: ${hoursRef}`,
    '',
  ].join('\n'),
})

/** The opening-hours fragment. */
const OPENING_HOURS_FRAGMENT = [
  '# Shown on every page that mentions the shop',
  'type: text',
  'key: hours',
  'element: p',
  `content: ${OPENING_HOURS}`,
  '',
].join('\n')

/**
 * Write the bakery into `<root>/site`, its fragment inside the site's folder,
 * or, with `sharedHours`, in `<root>/shared`, a folder outside it.
 */
async function writeBakery(options: { readonly sharedHours?: boolean } = {}): Promise<{
  readonly root: string
  readonly site: string
  readonly configPath: string
  readonly cleanup: () => Promise<void>
}> {
  const root = await mkdtemp(join(tmpdir(), 'sovrium-multifile-write-'))
  const site = join(root, 'site')
  const files = {
    ...bakeryFiles(
      options.sharedHours === true
        ? '../../../shared/opening-hours.yaml'
        : '../fragments/opening-hours.yaml'
    ),
    ...(options.sharedHours === true
      ? {}
      : { 'config/fragments/opening-hours.yaml': OPENING_HOURS_FRAGMENT }),
  }
  for (const [file, text] of Object.entries(files)) {
    await mkdir(dirname(join(site, file)), { recursive: true })
    await writeFile(join(site, file), text, 'utf-8')
  }
  if (options.sharedHours === true) {
    await mkdir(join(root, 'shared'), { recursive: true })
    await writeFile(join(root, 'shared', 'opening-hours.yaml'), OPENING_HOURS_FRAGMENT, 'utf-8')
  }
  return {
    root,
    site,
    configPath: join(site, 'app.yaml'),
    cleanup: () => rm(root, { recursive: true, force: true }),
  }
}

/** Every file under a folder, by its `/`-separated path from it, with its text. */
async function filesOf(folder: string): Promise<ReadonlyMap<string, string>> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true })
  const files = entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(folder, join(entry.parentPath, entry.name)).split(sep).join('/'))
    .toSorted()
  return new Map(
    await Promise.all(
      files.map(async (file) => [file, await readFile(join(folder, file), 'utf-8')] as const)
    )
  )
}

/**
 * The lines that differ between two readings of a folder, per file: the new
 * text of each differing line when the file kept its line count, and a
 * description of the change otherwise.
 */
const changedLines = (
  before: ReadonlyMap<string, string>,
  after: ReadonlyMap<string, string>
): Readonly<Record<string, readonly string[]>> =>
  Object.fromEntries(
    [...new Set([...before.keys(), ...after.keys()])].flatMap((file) => {
      const was = before.get(file)
      const now = after.get(file)
      if (was === now) return []
      if (was === undefined) return [[file, ['<file added>']]]
      if (now === undefined) return [[file, ['<file removed>']]]
      const old = was.split('\n')
      const next = now.split('\n')
      if (old.length !== next.length) {
        return [[file, [`<${old.length} lines became ${next.length}>`]]]
      }
      return [[file, next.filter((line, index) => line !== old[index])]]
    })
  )

/** The Claude Design canvas project inside a bundle. */
const canvasOf = (bundleDir: string): string =>
  join(bundleDir, 'adapters', 'claude-design', 'canvas')

/** The folder of Figma page documents inside a bundle. */
const figmaPagesOf = (bundleDir: string): string => join(bundleDir, 'adapters', 'figma', 'pages')

/** Replace a text on a page's default canvas board, as a designer edits it in Claude Design. */
async function rewriteBoard(
  bundleDir: string,
  page: string,
  text: string,
  replacement: string
): Promise<void> {
  const board = join(canvasOf(bundleDir), (await defaultBoardOf(bundleDir, page)).file)
  const html = await readFile(board, 'utf-8')
  expect(html, `the ${page} board does not draw "${text}"`).toContain(text)
  await writeFile(board, html.replaceAll(text, replacement), 'utf-8')
}

/** Set one theme's value of a colour token in a Claude Design project's `tokens.json`. */
async function setProjectColour(
  path: string,
  token: string,
  theme: 'light' | 'dark',
  value: string
): Promise<void> {
  const tokens = JSON.parse(await readFile(path, 'utf-8')) as unknown
  const found: unknown[] = []
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(walk)
    if (typeof node !== 'object' || node === null) return
    const record = node as Record<string, unknown>
    const colour = record['value']
    if (record['name'] === token && typeof colour === 'object' && colour !== null) {
      ;(colour as Record<string, unknown>)[theme] = value
      found.push(record)
    }
    Object.values(record).forEach(walk)
  }
  walk(tokens)
  expect(found, `the project holds no colour token ${token}`).toHaveLength(1)
  await writeFile(path, JSON.stringify(tokens, undefined, 2), 'utf-8')
}

// ─── A monorepo of apps sharing a brand kit, for the shared-folder criteria ──

/** The brand kit's design tokens, read by every app of the monorepo. */
const BRAND_KIT_DESIGN = ['colors:', "  primary: '#1d4ed8'", "  accent: '#f59e0b'", ''].join('\n')

/** The shared component template every app places on its home page. */
const SHARED_TEMPLATES = [
  '- name: brand-footer',
  '  type: container',
  '  children:',
  "    - { type: text, content: 'Northwind Traders, since 1998' }",
  '',
].join('\n')

interface Monorepo {
  readonly root: string
  readonly appDir: string
  readonly configPath: string
}

/**
 * `atelier-suite/` with `brand-kit/`, `shared/` and `apps/crm/`, under a
 * fresh temp root. `files` (path from the monorepo root → text) is written on
 * top, so a criterion adds the config and any partial it needs.
 */
async function writeMonorepo(files: Readonly<Record<string, string>>): Promise<Monorepo> {
  // The real path, so a name the engine prints (it resolves links: `/var` is
  // `/private/var` on macOS) is the name the assertions expect.
  const scratch = await realpath(await mkdtemp(join(tmpdir(), 'sovrium-shared-folders-')))
  const root = join(scratch, 'atelier-suite')
  const all: Readonly<Record<string, string>> = {
    'brand-kit/design.yaml': BRAND_KIT_DESIGN,
    'shared/templates.yaml': SHARED_TEMPLATES,
    ...files,
  }
  for (const [path, text] of Object.entries(all)) {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), text)
  }
  const appDir = join(root, 'apps', 'crm')
  await mkdir(appDir, { recursive: true })
  return { root, appDir, configPath: join(appDir, 'app.yaml') }
}

/** Remove the monorepo and the scratch folder that holds it. */
const removeMonorepo = (repo: Monorepo): Promise<void> =>
  rm(dirname(repo.root), { recursive: true, force: true })

/** The crm app's config: `sharedFolders` as given, then the body lines. */
const crmConfig = (sharedFolders: readonly string[], body: readonly string[]): string =>
  [
    'name: crm',
    ...(sharedFolders.length > 0
      ? ['sharedFolders:', ...sharedFolders.map((folder) => `  - ${folder}`)]
      : []),
    ...body,
    '',
  ].join('\n')

/** The crm app listing the brand kit, its connections from `ref`. */
const crmWithConnections = (ref: string): string =>
  crmConfig(['../../brand-kit'], ['connections:', `  $ref: ${ref}`])

/** The design and the templates read from the two shared folders. */
const SHARED_BODY: readonly string[] = [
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
]

test.describe('US-CLI-MULTI-FILE-CONFIG: Multi-File YAML Configuration with $ref', () => {
  test(
    'CLI-MULTIFILE-001: should load content from external YAML file via $ref',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A main config with $ref to external tables file
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))

      try {
        const tablesContent = [
          '- name: users',
          '  fields:',
          '    - name: email',
          '      type: email',
          '      required: true',
        ].join('\n')
        await writeFile(join(tempDir, 'tables.yaml'), tablesContent)

        const mainContent = ['name: test-ref-app', 'tables:', '  $ref: ./tables.yaml'].join('\n')
        const mainPath = join(tempDir, 'app.yaml')
        await writeFile(mainPath, mainContent)

        // WHEN: Config is validated
        const { exitCode, stdout } = await captureCliCommand('validate', [mainPath])

        // THEN: Validation succeeds (refs resolved)
        expect(exitCode).toBe(0)
        expect(stdout).toContain('Valid')
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MULTIFILE-002: should produce config equivalent to inline config after resolving $ref',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An app.yaml with $ref and an equivalent inline app-inline.yaml
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))

      try {
        const tablesContent = [
          '- name: contacts',
          '  fields:',
          '    - name: phone',
          '      type: single_line_text',
        ].join('\n')
        await writeFile(join(tempDir, 'tables.yaml'), tablesContent)

        const refConfig = ['name: equivalence-test', 'tables:', '  $ref: ./tables.yaml'].join('\n')
        const refPath = join(tempDir, 'app-ref.yaml')
        await writeFile(refPath, refConfig)

        const inlineConfig = [
          'name: equivalence-test',
          'tables:',
          '  - name: contacts',
          '    fields:',
          '      - name: phone',
          '        type: single_line_text',
        ].join('\n')
        const inlinePath = join(tempDir, 'app-inline.yaml')
        await writeFile(inlinePath, inlineConfig)

        // WHEN: Both configs are validated
        const refResult = await captureCliCommand('validate', [refPath])
        const inlineResult = await captureCliCommand('validate', [inlinePath])

        // THEN: Both configs are valid (functionally identical)
        expect(refResult.exitCode).toBe(0)
        expect(inlineResult.exitCode).toBe(0)
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MULTIFILE-003: should resolve multiple $ref properties independently',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A config with separate $ref for tables and pages
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))

      try {
        await writeFile(
          join(tempDir, 'tables.yaml'),
          '- name: products\n  fields:\n    - name: title\n      type: single_line_text\n      required: true'
        )
        await writeFile(
          join(tempDir, 'pages.yaml'),
          '- name: home\n  path: /\n  meta:\n    title: Home\n  components:\n    - type: text\n      element: h1\n      children:\n        - Welcome'
        )
        const mainPath = join(tempDir, 'app.yaml')
        await writeFile(
          mainPath,
          'name: multi-ref-app\ntables:\n  $ref: ./tables.yaml\npages:\n  $ref: ./pages.yaml'
        )

        // WHEN: Config is validated
        const { exitCode, stdout } = await captureCliCommand('validate', [mainPath])

        // THEN: Both $ref properties are resolved independently
        expect(exitCode).toBe(0)
        expect(stdout).toContain('Valid')
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MULTIFILE-004: should load and merge all referenced files correctly',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A config with $ref for tables, pages, and design
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))

      try {
        await writeFile(
          join(tempDir, 'tables.yaml'),
          '- name: orders\n  fields:\n    - name: total\n      type: number'
        )
        await writeFile(
          join(tempDir, 'pages.yaml'),
          '- name: dashboard\n  path: /dashboard\n  meta:\n    title: Dashboard\n  components:\n    - type: text\n      element: h1\n      children:\n        - Dashboard'
        )
        await writeFile(
          join(tempDir, 'design.yaml'),
          'colors:\n  primary: "#2563EB"\n  secondary: "#7C3AED"'
        )
        const mainPath = join(tempDir, 'app.yaml')
        await writeFile(
          mainPath,
          'name: full-ref-app\ntables:\n  $ref: ./tables.yaml\npages:\n  $ref: ./pages.yaml\ndesign:\n  $ref: ./design.yaml'
        )

        // WHEN: Config is validated
        const { exitCode, stdout } = await captureCliCommand('validate', [mainPath])

        // THEN: All referenced files are loaded and merged into a complete config
        expect(exitCode).toBe(0)
        expect(stdout).toContain('Valid')
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MULTIFILE-005: should resolve nested $ref recursively',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A config where tables.yaml references fields.yaml via nested $ref
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))

      try {
        await writeFile(
          join(tempDir, 'fields.yaml'),
          '- name: username\n  type: single_line_text\n  required: true\n- name: email\n  type: email\n  required: true'
        )
        await writeFile(
          join(tempDir, 'tables.yaml'),
          '- name: accounts\n  fields:\n    $ref: ./fields.yaml'
        )
        const mainPath = join(tempDir, 'app.yaml')
        await writeFile(mainPath, 'name: nested-ref-app\ntables:\n  $ref: ./tables.yaml')

        // WHEN: Running the validate CLI command on the nested config
        const { exitCode, stdout } = await captureCliCommand('validate', [mainPath])
        // THEN: Nested $ref properties are resolved recursively and validation passes
        expect(exitCode).toBe(0)
        expect(stdout).toContain('Valid')
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MULTIFILE-006: should detect and report circular references as error',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A config with circular $ref (file-a references file-b and file-b references file-a)
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))

      try {
        await writeFile(join(tempDir, 'file-a.yaml'), 'tables:\n  $ref: ./file-b.yaml')
        await writeFile(join(tempDir, 'file-b.yaml'), 'tables:\n  $ref: ./file-a.yaml')
        const mainPath = join(tempDir, 'app.yaml')
        await writeFile(mainPath, 'name: circular-ref-app\ntables:\n  $ref: ./file-a.yaml')

        // WHEN: Running the validate CLI command on the circular config
        const { exitCode, stderr } = await captureCliCommand('validate', [mainPath])
        // THEN: Validation fails with a circular/cycle reference error
        expect(exitCode).toBe(1)
        expect(stderr.toLowerCase()).toMatch(/circular|cycle|recursive/)
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MULTIFILE-007: should allow inline properties and $ref properties to coexist',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A config with inline properties (name, description, version) and a $ref for tables
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))

      try {
        await writeFile(
          join(tempDir, 'tables.yaml'),
          '- name: tasks\n  fields:\n    - name: title\n      type: single_line_text\n      required: true'
        )
        const mainContent = [
          'name: mixed-config-app',
          'description: App with inline and $ref properties',
          'version: 1.2.0',
          'tables:',
          '  $ref: ./tables.yaml',
        ].join('\n')
        const mainPath = join(tempDir, 'app.yaml')
        await writeFile(mainPath, mainContent)

        // WHEN: Running the validate CLI command on the mixed config
        const { exitCode, stdout } = await captureCliCommand('validate', [mainPath])
        // THEN: Validation passes with both inline and referenced properties resolved
        expect(exitCode).toBe(0)
        expect(stdout).toContain('Valid')
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MULTIFILE-008: should resolve paths relative to file containing the $ref',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A config referencing tables.yaml in a subdirectory via relative path
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))

      try {
        const configDir = join(tempDir, 'config')
        await mkdir(configDir, { recursive: true })
        await writeFile(
          join(configDir, 'tables.yaml'),
          '- name: inventory\n  fields:\n    - name: sku\n      type: single_line_text\n      required: true'
        )
        const mainPath = join(tempDir, 'app.yaml')
        await writeFile(mainPath, 'name: relative-path-app\ntables:\n  $ref: ./config/tables.yaml')

        // WHEN: Running the validate CLI command
        const { exitCode, stdout } = await captureCliCommand('validate', [mainPath])
        // THEN: Relative paths are resolved correctly and validation passes
        expect(exitCode).toBe(0)
        expect(stdout).toContain('Valid')
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MULTIFILE-009: should resolve nested relative paths correctly across directories',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A config with nested relative paths (tables.yaml references fields.yaml in same directory)
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))

      try {
        const configDir = join(tempDir, 'config')
        await mkdir(configDir, { recursive: true })
        await writeFile(
          join(configDir, 'fields.yaml'),
          '- name: first_name\n  type: single_line_text\n  required: true\n- name: last_name\n  type: single_line_text'
        )
        await writeFile(
          join(configDir, 'tables.yaml'),
          '- name: people\n  fields:\n    $ref: ./fields.yaml'
        )
        const mainPath = join(tempDir, 'app.yaml')
        await writeFile(
          mainPath,
          'name: nested-relative-app\ntables:\n  $ref: ./config/tables.yaml'
        )

        // WHEN: Running the validate CLI command on nested relative paths
        const { exitCode, stdout } = await captureCliCommand('validate', [mainPath])
        // THEN: Cross-directory relative paths are resolved correctly
        expect(exitCode).toBe(0)
        expect(stdout).toContain('Valid')
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MULTIFILE-010: should report path and line number for missing referenced file',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An app.yaml with $ref pointing to a nonexistent file
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))

      try {
        const mainContent = [
          'name: missing-ref-app',
          'tables:',
          '  $ref: ./nonexistent-tables.yaml',
        ].join('\n')
        const mainPath = join(tempDir, 'app.yaml')
        await writeFile(mainPath, mainContent)

        // WHEN: Config is validated
        const { exitCode, stderr } = await captureCliCommand('validate', [mainPath])

        // THEN: CLI exits with code 1 and reports the missing file path
        expect(exitCode).toBe(1)
        expect(stderr).toContain('nonexistent-tables.yaml')
        expect(stderr.toLowerCase()).toMatch(/not found|missing|no such file|does not exist/)
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MULTIFILE-011: should report cycle path for circular references',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A circular reference chain: app.yaml -> a.yaml -> b.yaml -> a.yaml
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))

      try {
        await writeFile(join(tempDir, 'a.yaml'), 'tables:\n  $ref: ./b.yaml')
        await writeFile(join(tempDir, 'b.yaml'), 'tables:\n  $ref: ./a.yaml')
        const mainContent = ['name: cycle-path-app', 'tables:', '  $ref: ./a.yaml'].join('\n')
        const mainPath = join(tempDir, 'app.yaml')
        await writeFile(mainPath, mainContent)

        // WHEN: Config is validated
        const { exitCode, stderr } = await captureCliCommand('validate', [mainPath])

        // THEN: The error message includes the cycle path
        expect(exitCode).toBe(1)
        expect(stderr.toLowerCase()).toMatch(/circular|cycle/)
        expect(stderr).toMatch(/a\.yaml|b\.yaml/)
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MULTIFILE-012: should report source file for invalid YAML in referenced file',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An app.yaml with $ref to tables.yaml which contains invalid YAML syntax
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))

      try {
        const invalidTablesContent = '- name: broken\n  fields: [unclosed bracket'
        await writeFile(join(tempDir, 'tables.yaml'), invalidTablesContent)
        const mainContent = ['name: invalid-ref-yaml-app', 'tables:', '  $ref: ./tables.yaml'].join(
          '\n'
        )
        const mainPath = join(tempDir, 'app.yaml')
        await writeFile(mainPath, mainContent)

        // WHEN: Config is validated
        const { exitCode, stderr } = await captureCliCommand('validate', [mainPath])

        // THEN: The error message identifies tables.yaml as the source of the parse error
        expect(exitCode).toBe(1)
        expect(stderr).toContain('tables.yaml')
        expect(stderr.toLowerCase()).toMatch(/parse|syntax|yaml/)
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MULTIFILE-013: should resolve $ref before validation with sovrium validate',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A config with $ref for tables and design
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))

      try {
        await writeFile(
          join(tempDir, 'tables.yaml'),
          '- name: events\n  fields:\n    - name: date\n      type: single_line_text'
        )
        await writeFile(join(tempDir, 'design.yaml'), 'colors:\n  primary: "#DC2626"')
        const mainContent = [
          'name: validate-ref-app',
          'tables:',
          '  $ref: ./tables.yaml',
          'design:',
          '  $ref: ./design.yaml',
        ].join('\n')
        const mainPath = join(tempDir, 'app.yaml')
        await writeFile(mainPath, mainContent)

        // WHEN: sovrium validate app.yaml is executed
        const { exitCode, stdout } = await captureCliCommand('validate', [mainPath])

        // THEN: All $ref values are resolved before validation and validation passes
        expect(exitCode).toBe(0)
        expect(stdout).toContain('Valid')
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MULTIFILE-014: should reference correct source file in validation errors',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A config with a $ref pointing to a file containing an invalid field type
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))

      try {
        const invalidTablesContent = [
          '- name: widgets',
          '  fields:',
          '    - name: color',
          '      type: imaginary_field_type',
        ].join('\n')
        await writeFile(join(tempDir, 'tables.yaml'), invalidTablesContent)
        const mainContent = [
          'name: validation-source-app',
          'tables:',
          '  $ref: ./tables.yaml',
        ].join('\n')
        const mainPath = join(tempDir, 'app.yaml')
        await writeFile(mainPath, mainContent)

        // WHEN: sovrium validate app.yaml is executed
        const { exitCode, stderr } = await captureCliCommand('validate', [mainPath])

        // THEN: The validation error references tables.yaml as the source
        expect(exitCode).toBe(1)
        expect(stderr).toContain('tables.yaml')
        expect(stderr.toLowerCase()).toMatch(/invalid|unknown|unsupported.*type/)
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MULTIFILE-015: should re-validate as Valid after a $ref referenced file is edited (validate-only, no --watch boot)',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A valid config with $ref for tables that will be modified
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))

      try {
        await writeFile(
          join(tempDir, 'tables.yaml'),
          '- name: logs\n  fields:\n    - name: message\n      type: single_line_text'
        )
        const mainContent = ['name: watch-ref-app', 'tables:', '  $ref: ./tables.yaml'].join('\n')
        const mainPath = join(tempDir, 'app.yaml')
        await writeFile(mainPath, mainContent)

        // Validate the initial config works
        const { exitCode: initialExitCode } = await captureCliCommand('validate', [mainPath])
        expect(initialExitCode).toBe(0)

        // WHEN: tables.yaml is modified
        const updatedTablesContent = [
          '- name: audit_logs',
          '  fields:',
          '    - name: message',
          '      type: single_line_text',
          '    - name: severity',
          '      type: single_line_text',
        ].join('\n')
        await writeFile(join(tempDir, 'tables.yaml'), updatedTablesContent)

        // THEN: The updated config still validates. This spec runs `validate` twice
        //       and never boots --watch; the live reload of a $ref file is
        //       CLI-START-WATCH-GRAPH-004 in specs/cli/starting-server/.
        const { exitCode: updatedExitCode, stdout } = await captureCliCommand('validate', [
          mainPath,
        ])
        expect(updatedExitCode).toBe(0)
        expect(stdout).toContain('Valid')
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MULTIFILE-016: should re-validate as Valid after a new $ref file is added (validate-only, no --watch boot)',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A simple config without $ref that will later add one
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))

      try {
        // Start with a simple config (no $ref)
        const mainContent = ['name: watch-new-ref-app'].join('\n')
        const mainPath = join(tempDir, 'app.yaml')
        await writeFile(mainPath, mainContent)

        // Validate initial config
        const { exitCode: initialExitCode } = await captureCliCommand('validate', [mainPath])
        expect(initialExitCode).toBe(0)

        // WHEN: app.yaml is updated to add a new $ref to pages.yaml
        const pagesContent = [
          '- name: about',
          '  path: /about',
          '  meta:',
          '    title: About Us',
          '  components:',
          '    - type: text',
          '      element: h1',
          '      children:',
          '        - About Us',
        ].join('\n')
        await writeFile(join(tempDir, 'pages.yaml'), pagesContent)

        const updatedMainContent = [
          'name: watch-new-ref-app',
          'pages:',
          '  $ref: ./pages.yaml',
        ].join('\n')
        await writeFile(mainPath, updatedMainContent)

        // THEN: The updated config with new $ref is valid
        const { exitCode, stdout } = await captureCliCommand('validate', [mainPath])
        expect(exitCode).toBe(0)
        expect(stdout).toContain('Valid')
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  // ==========================================================================
  // ARRAY-ELEMENT $ref RESOLUTION (CLI-MULTIFILE-017..024)
  //
  // These specs cover one-file-per-entity authoring where each array element
  // is itself a $ref pointing to a dedicated entity YAML file:
  //   tables:
  //     - $ref: ./tables/contacts.yaml
  //     - $ref: ./tables/deals.yaml
  // ==========================================================================

  test(
    'CLI-MULTIFILE-017: should resolve array-element $ref to full entity object (one-file-per-entity)',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An app.yaml whose `tables` array contains $ref entries to per-entity files
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))

      try {
        const tablesDir = join(tempDir, 'tables')
        await mkdir(tablesDir, { recursive: true })
        await writeFile(
          join(tablesDir, 'contacts.yaml'),
          [
            'name: contacts',
            'fields:',
            '  - name: email',
            '    type: email',
            '    required: true',
          ].join('\n')
        )
        await writeFile(
          join(tablesDir, 'deals.yaml'),
          ['name: deals', 'fields:', '  - name: amount', '    type: number'].join('\n')
        )

        const mainContent = [
          'name: array-ref-app',
          'tables:',
          '  - $ref: ./tables/contacts.yaml',
          '  - $ref: ./tables/deals.yaml',
        ].join('\n')
        const mainPath = join(tempDir, 'app.yaml')
        await writeFile(mainPath, mainContent)

        // WHEN: Config is validated
        const { exitCode, stdout } = await captureCliCommand('validate', [mainPath])

        // THEN: Each $ref array element is replaced with the entity object and validation passes
        expect(exitCode).toBe(0)
        expect(stdout).toContain('Valid')
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MULTIFILE-018: should resolve a mixed array of inline entities and $ref entries preserving order',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An app.yaml whose `tables` array mixes inline entries with $ref entries
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))

      try {
        await writeFile(
          join(tempDir, 'deals.yaml'),
          ['name: deals', 'fields:', '  - name: amount', '    type: number'].join('\n')
        )

        const mainContent = [
          'name: mixed-array-ref-app',
          'tables:',
          '  - name: contacts',
          '    fields:',
          '      - name: email',
          '        type: email',
          '  - $ref: ./deals.yaml',
          '  - name: tasks',
          '    fields:',
          '      - name: title',
          '        type: single_line_text',
        ].join('\n')
        const mainPath = join(tempDir, 'app.yaml')
        await writeFile(mainPath, mainContent)

        // WHEN: Config is validated
        const { exitCode, stdout } = await captureCliCommand('validate', [mainPath])

        // THEN: Inline and $ref entries coexist and validation passes
        expect(exitCode).toBe(0)
        expect(stdout).toContain('Valid')
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MULTIFILE-019: should treat an array-element $ref as a full-object replacement (no splicing)',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An app.yaml `pages` array where each $ref points to a file containing a single
      // page object (NOT an array — semantics: replace this node verbatim with the file content)
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))

      try {
        const pagesDir = join(tempDir, 'pages')
        await mkdir(pagesDir, { recursive: true })
        await writeFile(
          join(pagesDir, 'home.yaml'),
          [
            'name: home',
            'path: /',
            'meta:',
            '  title: Home',
            'components:',
            '  - type: text',
            '    element: h1',
            '    children:',
            '      - Welcome',
          ].join('\n')
        )
        await writeFile(
          join(pagesDir, 'about.yaml'),
          [
            'name: about',
            'path: /about',
            'meta:',
            '  title: About',
            'components:',
            '  - type: text',
            '    element: h1',
            '    children:',
            '      - About Us',
          ].join('\n')
        )

        const mainContent = [
          'name: page-per-file-app',
          'pages:',
          '  - $ref: ./pages/home.yaml',
          '  - $ref: ./pages/about.yaml',
        ].join('\n')
        const mainPath = join(tempDir, 'app.yaml')
        await writeFile(mainPath, mainContent)

        // WHEN: Config is validated
        const { exitCode, stdout } = await captureCliCommand('validate', [mainPath])

        // THEN: Each $ref node is replaced with its file's full object (the page) — not spliced
        expect(exitCode).toBe(0)
        expect(stdout).toContain('Valid')
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MULTIFILE-020: should detect circular references at array-element level',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An app.yaml `tables` array referencing a.yaml, which transitively references
      // itself via b.yaml's tables array
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))

      try {
        await writeFile(
          join(tempDir, 'a.yaml'),
          ['name: a', 'tables:', '  - $ref: ./b.yaml'].join('\n')
        )
        await writeFile(
          join(tempDir, 'b.yaml'),
          ['name: b', 'tables:', '  - $ref: ./a.yaml'].join('\n')
        )
        const mainContent = ['name: array-cycle-app', 'tables:', '  - $ref: ./a.yaml'].join('\n')
        const mainPath = join(tempDir, 'app.yaml')
        await writeFile(mainPath, mainContent)

        // WHEN: Config is validated
        const { exitCode, stderr } = await captureCliCommand('validate', [mainPath])

        // THEN: Validation fails with the exact "Circular $ref detected:" wire-format error
        expect(exitCode).toBe(1)
        expect(stderr).toContain('Circular $ref detected:')
        expect(stderr).toMatch(/a\.yaml|b\.yaml/)
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MULTIFILE-021: should attribute validation errors to the array-element source file',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An app.yaml `tables` array where one entity file contains an invalid field type
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))

      try {
        const tablesDir = join(tempDir, 'tables')
        await mkdir(tablesDir, { recursive: true })
        await writeFile(
          join(tablesDir, 'contacts.yaml'),
          ['name: contacts', 'fields:', '  - name: email', '    type: email'].join('\n')
        )
        await writeFile(
          join(tablesDir, 'widgets.yaml'),
          ['name: widgets', 'fields:', '  - name: color', '    type: imaginary_field_type'].join(
            '\n'
          )
        )

        const mainContent = [
          'name: array-attribution-app',
          'tables:',
          '  - $ref: ./tables/contacts.yaml',
          '  - $ref: ./tables/widgets.yaml',
        ].join('\n')
        const mainPath = join(tempDir, 'app.yaml')
        await writeFile(mainPath, mainContent)

        // WHEN: Config is validated
        const { exitCode, stderr } = await captureCliCommand('validate', [mainPath])

        // THEN: The error references widgets.yaml as the source (parity with CLI-MULTIFILE-014)
        expect(exitCode).toBe(1)
        expect(stderr).toContain('widgets.yaml')
        expect(stderr.toLowerCase()).toMatch(/invalid|unknown|unsupported.*type/)
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MULTIFILE-022: should report path for a missing file referenced from an array element',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An app.yaml `tables` array referencing a file that does not exist
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))

      try {
        const mainContent = [
          'name: array-missing-ref-app',
          'tables:',
          '  - $ref: ./tables/missing-entity.yaml',
        ].join('\n')
        const mainPath = join(tempDir, 'app.yaml')
        await writeFile(mainPath, mainContent)

        // WHEN: Config is validated
        const { exitCode, stderr } = await captureCliCommand('validate', [mainPath])

        // THEN: CLI exits 1 with the canonical "Referenced file not found:" wire-format error
        // and the absolute path of the missing file
        expect(exitCode).toBe(1)
        expect(stderr).toContain('Referenced file not found:')
        expect(stderr).toContain('missing-entity.yaml')
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MULTIFILE-023: should report the source file for malformed YAML referenced from an array element',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An app.yaml `tables` array referencing an entity file containing invalid YAML
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))

      try {
        const tablesDir = join(tempDir, 'tables')
        await mkdir(tablesDir, { recursive: true })
        await writeFile(join(tablesDir, 'broken.yaml'), 'name: broken\nfields: [unclosed bracket')
        const mainContent = [
          'name: array-malformed-ref-app',
          'tables:',
          '  - $ref: ./tables/broken.yaml',
        ].join('\n')
        const mainPath = join(tempDir, 'app.yaml')
        await writeFile(mainPath, mainContent)

        // WHEN: Config is validated
        const { exitCode, stderr } = await captureCliCommand('validate', [mainPath])

        // THEN: The error message identifies broken.yaml as the source of the parse failure
        expect(exitCode).toBe(1)
        expect(stderr).toContain('Failed to parse referenced file')
        expect(stderr).toContain('broken.yaml')
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MULTIFILE-024: should re-validate as Valid after an array-element referenced file is edited (validate-only, no --watch boot)',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An app.yaml `tables` array referencing per-entity files that will be modified
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))

      try {
        const tablesDir = join(tempDir, 'tables')
        await mkdir(tablesDir, { recursive: true })
        await writeFile(
          join(tablesDir, 'contacts.yaml'),
          ['name: contacts', 'fields:', '  - name: email', '    type: email'].join('\n')
        )
        const mainContent = [
          'name: array-watch-app',
          'tables:',
          '  - $ref: ./tables/contacts.yaml',
        ].join('\n')
        const mainPath = join(tempDir, 'app.yaml')
        await writeFile(mainPath, mainContent)

        // Initial validation succeeds
        const { exitCode: initialExitCode } = await captureCliCommand('validate', [mainPath])
        expect(initialExitCode).toBe(0)

        // WHEN: The array-element referenced file is updated
        await writeFile(
          join(tablesDir, 'contacts.yaml'),
          [
            'name: contacts',
            'fields:',
            '  - name: email',
            '    type: email',
            '  - name: phone',
            '    type: single_line_text',
          ].join('\n')
        )

        // THEN: The updated config still validates. This spec runs `validate` twice
        //       and never boots --watch; the live reload of an array-element
        //       $ref file is CLI-START-WATCH-GRAPH-005 in specs/cli/starting-server/.
        const { exitCode, stdout } = await captureCliCommand('validate', [mainPath])
        expect(exitCode).toBe(0)
        expect(stdout).toContain('Valid')
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression) ONE OPTIMIZED test verifying multi-file $ref
  // resolution works end to end. See the individual @spec tests for the exhaustive
  // criteria.
  // ============================================================================

  // ============================================================================
  // A `$ref` THAT NAMES A COMPONENT TEMPLATE (CLI-MULTIFILE-025..028)
  // `$ref` carries two meanings in a YAML config: a file to include, and the
  // name of an `app.components` template to place. A value that is a bare
  // name (no `/`, no `\`, no `.`) is a template; anything path-shaped is a
  // file. A template with no placeholders is placed with `$ref` alone.
  // ============================================================================

  test(
    'CLI-MULTIFILE-025: should place a component template by name with a bare $ref in a single-file YAML config',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: One app.yaml declaring a placeholder-free `trust-strip` template
      // and a pricing page that places it with `$ref` alone — no `vars` key
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))

      try {
        const mainPath = join(tempDir, 'app.yaml')
        await writeFile(
          mainPath,
          [
            'name: pricing-site',
            'components:',
            '  - name: trust-strip',
            '    type: container',
            '    children:',
            "      - { type: text, content: 'No card required. Cancel anytime.' }",
            'pages:',
            '  - name: pricing',
            '    path: /pricing',
            '    components:',
            "      - { type: text, props: { level: h1 }, content: 'Pricing' }",
            '      - $ref: trust-strip',
          ].join('\n')
        )

        // WHEN: The config is validated
        const { exitCode, stdout, stderr } = await captureCliCommand('validate', [mainPath])

        // THEN: The bare name is read as the template, not as a missing file
        expect(stderr).not.toContain('Referenced file not found')
        expect(exitCode).toBe(0)
        expect(stdout).toContain('Valid')

        // WHEN: The same config is started and the page is opened
        const server = await startCliWithConfigFile(mainPath, { port: 0 })
        try {
          await page.goto(`${server.url}/pricing`)

          // THEN: The template renders where it was placed
          await expect(page.locator('[data-testid="component-trust-strip"]')).toHaveText(
            'No card required. Cancel anytime.'
          )
        } finally {
          await server.cleanup()
        }
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MULTIFILE-026: should place templates by name from a page partial, with and without vars',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: A split config — the template library in config/components.yaml,
      // the pricing page in config/pages/pricing.yaml — where the page places a
      // placeholder-free template bare and a `plan-card` template with vars
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))

      try {
        await mkdir(join(tempDir, 'config', 'pages'), { recursive: true })
        await writeFile(
          join(tempDir, 'config', 'components.yaml'),
          [
            '- name: trust-strip',
            '  type: container',
            '  children:',
            "    - { type: text, content: 'No card required. Cancel anytime.' }",
            '- name: plan-card',
            '  type: container',
            '  children:',
            "    - { type: text, props: { level: h2 }, content: '$plan' }",
            "    - { type: text, content: '$price' }",
          ].join('\n')
        )
        await writeFile(
          join(tempDir, 'config', 'pages', 'pricing.yaml'),
          [
            'name: pricing',
            'path: /pricing',
            'components:',
            '  - $ref: plan-card',
            '    vars:',
            '      plan: Team',
            "      price: '29 € per month'",
            '  - $ref: trust-strip',
          ].join('\n')
        )
        const mainPath = join(tempDir, 'app.yaml')
        await writeFile(
          mainPath,
          [
            'name: pricing-site',
            'components:',
            '  $ref: ./config/components.yaml',
            'pages:',
            '  - $ref: ./config/pages/pricing.yaml',
          ].join('\n')
        )

        // WHEN: The config is validated
        const { exitCode, stdout, stderr } = await captureCliCommand('validate', [mainPath])

        // THEN: Both placements inside the partial are read as templates, and
        // the bare one is not looked up next to pricing.yaml as a file
        expect(stderr).not.toContain('Referenced file not found')
        expect(exitCode).toBe(0)
        expect(stdout).toContain('Valid')

        // WHEN: The config is started and the pricing page is opened
        const server = await startCliWithConfigFile(mainPath, { port: 0 })
        try {
          await page.goto(`${server.url}/pricing`)

          // THEN: The template placed with vars renders them
          const planCard = page.locator('[data-testid="component-plan-card"]')
          await expect(planCard.getByRole('heading', { level: 2 })).toHaveText('Team')
          await expect(planCard).toContainText('29 € per month')

          // THEN: The template placed without vars renders as written
          await expect(page.locator('[data-testid="component-trust-strip"]')).toHaveText(
            'No card required. Cancel anytime.'
          )
        } finally {
          await server.cleanup()
        }
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MULTIFILE-027: should keep resolving every path-shaped $ref as a file next to a template placed by name',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: One page whose component tree mixes every include shape a config uses
      // — `./` partial, bare filename with an extension, `../` partial, JSON partial
      // — with a template placed by bare name, inside a root that also includes a
      // whole section and an array element
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))

      try {
        await mkdir(join(tempDir, 'config', 'pages', 'partials'), { recursive: true })
        await mkdir(join(tempDir, 'config', 'shared'), { recursive: true })
        await writeFile(
          join(tempDir, 'config', 'components.yaml'),
          [
            '- name: trust-strip',
            '  type: container',
            '  children:',
            "    - { type: text, content: 'No card required. Cancel anytime.' }",
          ].join('\n')
        )
        await writeFile(
          join(tempDir, 'config', 'pages', '_site-header.yaml'),
          [
            'type: container',
            'element: header',
            'children:',
            "  - { type: text, content: 'Northwind Studio' }",
          ].join('\n')
        )
        await writeFile(
          join(tempDir, 'config', 'pages', '_site-footer.yaml'),
          [
            'type: container',
            'element: footer',
            'children:',
            "  - { type: text, content: '© 2026 Northwind Studio' }",
          ].join('\n')
        )
        await writeFile(
          join(tempDir, 'config', 'shared', '_announcement.yaml'),
          ['type: text', "content: 'Spring offer: two months free on yearly plans'"].join('\n')
        )
        await writeFile(
          join(tempDir, 'config', 'pages', 'partials', 'hero.json'),
          JSON.stringify({
            type: 'text',
            props: { level: 'h1' },
            content: 'Plans for small studios',
          })
        )
        await writeFile(
          join(tempDir, 'config', 'pages', 'home.yaml'),
          [
            'name: home',
            'path: /',
            'components:',
            '  - $ref: ./_site-header.yaml',
            '  - $ref: ../shared/_announcement.yaml',
            '  - $ref: ./partials/hero.json',
            '  - $ref: trust-strip',
            '  - $ref: _site-footer.yaml',
          ].join('\n')
        )
        const mainPath = join(tempDir, 'app.yaml')
        await writeFile(
          mainPath,
          [
            'name: studio-site',
            'components:',
            '  $ref: ./config/components.yaml',
            'pages:',
            '  - $ref: ./config/pages/home.yaml',
          ].join('\n')
        )

        // WHEN: The config is validated
        const { exitCode, stdout, stderr } = await captureCliCommand('validate', [mainPath])

        // THEN: The graph resolves — every path-shaped value was read as a file
        // and the bare name was left for the template library
        expect(stderr).not.toContain('Referenced file not found')
        expect(exitCode).toBe(0)
        expect(stdout).toContain('Valid')

        // WHEN: The config is started and the home page is opened
        const server = await startCliWithConfigFile(mainPath, { port: 0 })
        try {
          await page.goto(`${server.url}/`)

          // THEN: Each included partial rendered in place
          await expect(page.locator('header')).toContainText('Northwind Studio')
          await expect(
            page.getByText('Spring offer: two months free on yearly plans')
          ).toBeVisible()
          await expect(page.getByRole('heading', { level: 1 })).toHaveText(
            'Plans for small studios'
          )
          await expect(page.locator('footer')).toContainText('© 2026 Northwind Studio')

          // THEN: And the template placed by name rendered among them
          await expect(page.locator('[data-testid="component-trust-strip"]')).toHaveText(
            'No card required. Cancel anytime.'
          )
        } finally {
          await server.cleanup()
        }
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MULTIFILE-028: should refuse a bare $ref that names no template and name both possible meanings',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A page that places `plan-crad` — a typo of the `plan-card`
      // template — with a bare `$ref`, and no file of that name anywhere
      const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))

      try {
        const mainPath = join(tempDir, 'app.yaml')
        await writeFile(
          mainPath,
          [
            'name: pricing-site',
            'components:',
            '  - name: plan-card',
            '    type: container',
            '    children:',
            "      - { type: text, content: 'Team' }",
            'pages:',
            '  - name: pricing',
            '    path: /pricing',
            '    components:',
            '      - $ref: plan-crad',
          ].join('\n')
        )

        // WHEN: The config is validated
        const { exitCode, stdout, stderr } = await captureCliCommand('validate', [mainPath])
        const output = `${stdout}\n${stderr}`

        // THEN: Validation fails
        expect(exitCode).not.toBe(0)

        // THEN: The error names the value, says no template in app.components
        // carries that name, and shows how a file include would be written
        expect(output).toContain('plan-crad')
        expect(output).toContain('app.components')
        expect(output).toContain('./plan-crad.yaml')

        // THEN: It is not the bare file-resolver message, which reads a
        // template name as a path next to app.yaml
        expect(output).not.toContain(`Referenced file not found: ${join(tempDir, 'plan-crad')}`)
      } finally {
        await rm(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-MULTIFILE-REGRESSION: user can complete full multi-file $ref workflow',
    { tag: ['@regression', '@domain:cli'] },
    async ({ page }) => {
      await test.step('CLI-MULTIFILE-001: Load content from external YAML file via $ref', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))
        try {
          await writeFile(
            join(dir, 'tables.yaml'),
            '- name: users\n  fields:\n    - name: email\n      type: email\n      required: true'
          )
          const mainPath = join(dir, 'app.yaml')
          await writeFile(mainPath, 'name: test-ref-app\ntables:\n  $ref: ./tables.yaml')
          const { exitCode, stdout } = await captureCliCommand('validate', [mainPath])
          expect(exitCode).toBe(0)
          expect(stdout).toContain('Valid')
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-MULTIFILE-002: Resolved config equivalent to inline config', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))
        try {
          await writeFile(
            join(dir, 'tables.yaml'),
            '- name: contacts\n  fields:\n    - name: phone\n      type: single_line_text'
          )
          const refPath = join(dir, 'app-ref.yaml')
          await writeFile(refPath, 'name: equivalence-test\ntables:\n  $ref: ./tables.yaml')
          const inlinePath = join(dir, 'app-inline.yaml')
          await writeFile(
            inlinePath,
            'name: equivalence-test\ntables:\n  - name: contacts\n    fields:\n      - name: phone\n        type: single_line_text'
          )
          const refResult = await captureCliCommand('validate', [refPath])
          const inlineResult = await captureCliCommand('validate', [inlinePath])
          expect(refResult.exitCode).toBe(0)
          expect(inlineResult.exitCode).toBe(0)
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-MULTIFILE-003: Resolve multiple $ref properties independently', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))
        try {
          await writeFile(
            join(dir, 'tables.yaml'),
            '- name: products\n  fields:\n    - name: title\n      type: single_line_text\n      required: true'
          )
          await writeFile(
            join(dir, 'pages.yaml'),
            '- name: home\n  path: /\n  meta:\n    title: Home\n  components:\n    - type: text\n      element: h1\n      children:\n        - Welcome'
          )
          const mainPath = join(dir, 'app.yaml')
          await writeFile(
            mainPath,
            'name: multi-ref-app\ntables:\n  $ref: ./tables.yaml\npages:\n  $ref: ./pages.yaml'
          )
          const { exitCode, stdout } = await captureCliCommand('validate', [mainPath])
          expect(exitCode).toBe(0)
          expect(stdout).toContain('Valid')
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-MULTIFILE-004: Load and merge all referenced files correctly', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))
        try {
          await writeFile(
            join(dir, 'tables.yaml'),
            '- name: orders\n  fields:\n    - name: total\n      type: number'
          )
          await writeFile(
            join(dir, 'pages.yaml'),
            '- name: dashboard\n  path: /dashboard\n  meta:\n    title: Dashboard\n  components:\n    - type: text\n      element: h1\n      children:\n        - Dashboard'
          )
          await writeFile(
            join(dir, 'design.yaml'),
            'colors:\n  primary: "#2563EB"\n  secondary: "#7C3AED"'
          )
          const mainPath = join(dir, 'app.yaml')
          await writeFile(
            mainPath,
            'name: full-ref-app\ntables:\n  $ref: ./tables.yaml\npages:\n  $ref: ./pages.yaml\ndesign:\n  $ref: ./design.yaml'
          )
          const { exitCode, stdout } = await captureCliCommand('validate', [mainPath])
          expect(exitCode).toBe(0)
          expect(stdout).toContain('Valid')
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-MULTIFILE-005: Resolve nested $ref recursively', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))
        try {
          await writeFile(
            join(dir, 'fields.yaml'),
            '- name: username\n  type: single_line_text\n  required: true\n- name: email\n  type: email\n  required: true'
          )
          await writeFile(
            join(dir, 'tables.yaml'),
            '- name: accounts\n  fields:\n    $ref: ./fields.yaml'
          )
          const mainPath = join(dir, 'app.yaml')
          await writeFile(mainPath, 'name: nested-ref-app\ntables:\n  $ref: ./tables.yaml')
          const { exitCode, stdout } = await captureCliCommand('validate', [mainPath])
          expect(exitCode).toBe(0)
          expect(stdout).toContain('Valid')
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-MULTIFILE-006: Detect and report circular references as error', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))
        try {
          await writeFile(join(dir, 'file-a.yaml'), 'tables:\n  $ref: ./file-b.yaml')
          await writeFile(join(dir, 'file-b.yaml'), 'tables:\n  $ref: ./file-a.yaml')
          const mainPath = join(dir, 'app.yaml')
          await writeFile(mainPath, 'name: circular-ref-app\ntables:\n  $ref: ./file-a.yaml')
          const { exitCode, stderr } = await captureCliCommand('validate', [mainPath])
          expect(exitCode).toBe(1)
          expect(stderr.toLowerCase()).toMatch(/circular|cycle|recursive/)
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-MULTIFILE-007: Allow inline and $ref properties to coexist', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))
        try {
          await writeFile(
            join(dir, 'tables.yaml'),
            '- name: tasks\n  fields:\n    - name: title\n      type: single_line_text\n      required: true'
          )
          const mainPath = join(dir, 'app.yaml')
          await writeFile(
            mainPath,
            'name: mixed-config-app\ndescription: App with inline and $ref properties\nversion: 1.2.0\ntables:\n  $ref: ./tables.yaml'
          )
          const { exitCode, stdout } = await captureCliCommand('validate', [mainPath])
          expect(exitCode).toBe(0)
          expect(stdout).toContain('Valid')
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-MULTIFILE-008: Resolve paths relative to file containing the $ref', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))
        try {
          const configDir = join(dir, 'config')
          await mkdir(configDir, { recursive: true })
          await writeFile(
            join(configDir, 'tables.yaml'),
            '- name: inventory\n  fields:\n    - name: sku\n      type: single_line_text\n      required: true'
          )
          const mainPath = join(dir, 'app.yaml')
          await writeFile(
            mainPath,
            'name: relative-path-app\ntables:\n  $ref: ./config/tables.yaml'
          )
          const { exitCode, stdout } = await captureCliCommand('validate', [mainPath])
          expect(exitCode).toBe(0)
          expect(stdout).toContain('Valid')
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-MULTIFILE-009: Resolve nested relative paths across directories', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))
        try {
          const configDir = join(dir, 'config')
          await mkdir(configDir, { recursive: true })
          await writeFile(
            join(configDir, 'fields.yaml'),
            '- name: first_name\n  type: single_line_text\n  required: true\n- name: last_name\n  type: single_line_text'
          )
          await writeFile(
            join(configDir, 'tables.yaml'),
            '- name: people\n  fields:\n    $ref: ./fields.yaml'
          )
          const mainPath = join(dir, 'app.yaml')
          await writeFile(
            mainPath,
            'name: nested-relative-app\ntables:\n  $ref: ./config/tables.yaml'
          )
          const { exitCode, stdout } = await captureCliCommand('validate', [mainPath])
          expect(exitCode).toBe(0)
          expect(stdout).toContain('Valid')
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-MULTIFILE-010: Report path for missing referenced file', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))
        try {
          const mainPath = join(dir, 'app.yaml')
          await writeFile(
            mainPath,
            'name: missing-ref-app\ntables:\n  $ref: ./nonexistent-tables.yaml'
          )
          const { exitCode, stderr } = await captureCliCommand('validate', [mainPath])
          expect(exitCode).toBe(1)
          expect(stderr).toContain('nonexistent-tables.yaml')
          expect(stderr.toLowerCase()).toMatch(/not found|missing|no such file|does not exist/)
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-MULTIFILE-011: Report cycle path for circular references', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))
        try {
          await writeFile(join(dir, 'a.yaml'), 'tables:\n  $ref: ./b.yaml')
          await writeFile(join(dir, 'b.yaml'), 'tables:\n  $ref: ./a.yaml')
          const mainPath = join(dir, 'app.yaml')
          await writeFile(mainPath, 'name: cycle-path-app\ntables:\n  $ref: ./a.yaml')
          const { exitCode, stderr } = await captureCliCommand('validate', [mainPath])
          expect(exitCode).toBe(1)
          expect(stderr.toLowerCase()).toMatch(/circular|cycle/)
          expect(stderr).toMatch(/a\.yaml|b\.yaml/)
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-MULTIFILE-012: Report source file for invalid YAML in referenced file', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))
        try {
          await writeFile(join(dir, 'tables.yaml'), '- name: broken\n  fields: [unclosed bracket')
          const mainPath = join(dir, 'app.yaml')
          await writeFile(mainPath, 'name: invalid-ref-yaml-app\ntables:\n  $ref: ./tables.yaml')
          const { exitCode, stderr } = await captureCliCommand('validate', [mainPath])
          expect(exitCode).toBe(1)
          expect(stderr).toContain('tables.yaml')
          expect(stderr.toLowerCase()).toMatch(/parse|syntax|yaml/)
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-MULTIFILE-013: Resolve $ref before validation with sovrium validate', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))
        try {
          await writeFile(
            join(dir, 'tables.yaml'),
            '- name: events\n  fields:\n    - name: date\n      type: single_line_text'
          )
          await writeFile(join(dir, 'design.yaml'), 'colors:\n  primary: "#DC2626"')
          const mainPath = join(dir, 'app.yaml')
          await writeFile(
            mainPath,
            'name: validate-ref-app\ntables:\n  $ref: ./tables.yaml\ndesign:\n  $ref: ./design.yaml'
          )
          const { exitCode, stdout } = await captureCliCommand('validate', [mainPath])
          expect(exitCode).toBe(0)
          expect(stdout).toContain('Valid')
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-MULTIFILE-014: Reference correct source file in validation errors', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))
        try {
          await writeFile(
            join(dir, 'tables.yaml'),
            '- name: widgets\n  fields:\n    - name: color\n      type: imaginary_field_type'
          )
          const mainPath = join(dir, 'app.yaml')
          await writeFile(mainPath, 'name: validation-source-app\ntables:\n  $ref: ./tables.yaml')
          const { exitCode, stderr } = await captureCliCommand('validate', [mainPath])
          expect(exitCode).toBe(1)
          expect(stderr).toContain('tables.yaml')
          expect(stderr.toLowerCase()).toMatch(/invalid|unknown|unsupported.*type/)
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-MULTIFILE-015: Re-validate as Valid after a $ref referenced file is edited (validate-only)', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))
        try {
          await writeFile(
            join(dir, 'tables.yaml'),
            '- name: logs\n  fields:\n    - name: message\n      type: single_line_text'
          )
          const mainPath = join(dir, 'app.yaml')
          await writeFile(mainPath, 'name: watch-ref-app\ntables:\n  $ref: ./tables.yaml')
          const { exitCode: initialExitCode } = await captureCliCommand('validate', [mainPath])
          expect(initialExitCode).toBe(0)
          await writeFile(
            join(dir, 'tables.yaml'),
            '- name: audit_logs\n  fields:\n    - name: message\n      type: single_line_text\n    - name: severity\n      type: single_line_text'
          )
          const { exitCode, stdout } = await captureCliCommand('validate', [mainPath])
          expect(exitCode).toBe(0)
          expect(stdout).toContain('Valid')
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-MULTIFILE-016: Re-validate as Valid after a new $ref file is added (validate-only)', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))
        try {
          const mainPath = join(dir, 'app.yaml')
          await writeFile(mainPath, 'name: watch-new-ref-app')
          const { exitCode: initialExitCode } = await captureCliCommand('validate', [mainPath])
          expect(initialExitCode).toBe(0)
          await writeFile(
            join(dir, 'pages.yaml'),
            '- name: about\n  path: /about\n  meta:\n    title: About Us\n  components:\n    - type: text\n      element: h1\n      children:\n        - About Us'
          )
          await writeFile(mainPath, 'name: watch-new-ref-app\npages:\n  $ref: ./pages.yaml')
          const { exitCode, stdout } = await captureCliCommand('validate', [mainPath])
          expect(exitCode).toBe(0)
          expect(stdout).toContain('Valid')
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-MULTIFILE-017: Array-element $ref resolves to full entity object', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))
        try {
          const tablesDir = join(dir, 'tables')
          await mkdir(tablesDir, { recursive: true })
          await writeFile(
            join(tablesDir, 'contacts.yaml'),
            'name: contacts\nfields:\n  - name: email\n    type: email\n    required: true'
          )
          await writeFile(
            join(tablesDir, 'deals.yaml'),
            'name: deals\nfields:\n  - name: amount\n    type: number'
          )
          const mainPath = join(dir, 'app.yaml')
          await writeFile(
            mainPath,
            'name: array-ref-app\ntables:\n  - $ref: ./tables/contacts.yaml\n  - $ref: ./tables/deals.yaml'
          )
          const { exitCode, stdout } = await captureCliCommand('validate', [mainPath])
          expect(exitCode).toBe(0)
          expect(stdout).toContain('Valid')
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-MULTIFILE-018: Mixed array of inline entities and $ref entries preserves order', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))
        try {
          await writeFile(
            join(dir, 'deals.yaml'),
            'name: deals\nfields:\n  - name: amount\n    type: number'
          )
          const mainPath = join(dir, 'app.yaml')
          await writeFile(
            mainPath,
            'name: mixed-array-ref-app\ntables:\n  - name: contacts\n    fields:\n      - name: email\n        type: email\n  - $ref: ./deals.yaml\n  - name: tasks\n    fields:\n      - name: title\n        type: single_line_text'
          )
          const { exitCode, stdout } = await captureCliCommand('validate', [mainPath])
          expect(exitCode).toBe(0)
          expect(stdout).toContain('Valid')
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-MULTIFILE-019: Array-element $ref is a full-object replacement (no splicing)', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))
        try {
          const pagesDir = join(dir, 'pages')
          await mkdir(pagesDir, { recursive: true })
          await writeFile(
            join(pagesDir, 'home.yaml'),
            'name: home\npath: /\nmeta:\n  title: Home\ncomponents:\n  - type: text\n    element: h1\n    children:\n      - Welcome'
          )
          await writeFile(
            join(pagesDir, 'about.yaml'),
            'name: about\npath: /about\nmeta:\n  title: About\ncomponents:\n  - type: text\n    element: h1\n    children:\n      - About Us'
          )
          const mainPath = join(dir, 'app.yaml')
          await writeFile(
            mainPath,
            'name: page-per-file-app\npages:\n  - $ref: ./pages/home.yaml\n  - $ref: ./pages/about.yaml'
          )
          const { exitCode, stdout } = await captureCliCommand('validate', [mainPath])
          expect(exitCode).toBe(0)
          expect(stdout).toContain('Valid')
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-MULTIFILE-020: Detect circular references at array-element level', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))
        try {
          await writeFile(join(dir, 'a.yaml'), 'name: a\ntables:\n  - $ref: ./b.yaml')
          await writeFile(join(dir, 'b.yaml'), 'name: b\ntables:\n  - $ref: ./a.yaml')
          const mainPath = join(dir, 'app.yaml')
          await writeFile(mainPath, 'name: array-cycle-app\ntables:\n  - $ref: ./a.yaml')
          const { exitCode, stderr } = await captureCliCommand('validate', [mainPath])
          expect(exitCode).toBe(1)
          expect(stderr).toContain('Circular $ref detected:')
          expect(stderr).toMatch(/a\.yaml|b\.yaml/)
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-MULTIFILE-021: Attribute validation errors to array-element source file', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))
        try {
          const tablesDir = join(dir, 'tables')
          await mkdir(tablesDir, { recursive: true })
          await writeFile(
            join(tablesDir, 'contacts.yaml'),
            'name: contacts\nfields:\n  - name: email\n    type: email'
          )
          await writeFile(
            join(tablesDir, 'widgets.yaml'),
            'name: widgets\nfields:\n  - name: color\n    type: imaginary_field_type'
          )
          const mainPath = join(dir, 'app.yaml')
          await writeFile(
            mainPath,
            'name: array-attribution-app\ntables:\n  - $ref: ./tables/contacts.yaml\n  - $ref: ./tables/widgets.yaml'
          )
          const { exitCode, stderr } = await captureCliCommand('validate', [mainPath])
          expect(exitCode).toBe(1)
          expect(stderr).toContain('widgets.yaml')
          expect(stderr.toLowerCase()).toMatch(/invalid|unknown|unsupported.*type/)
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-MULTIFILE-022: Report path for missing array-element referenced file', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))
        try {
          const mainPath = join(dir, 'app.yaml')
          await writeFile(
            mainPath,
            'name: array-missing-ref-app\ntables:\n  - $ref: ./tables/missing-entity.yaml'
          )
          const { exitCode, stderr } = await captureCliCommand('validate', [mainPath])
          expect(exitCode).toBe(1)
          expect(stderr).toContain('Referenced file not found:')
          expect(stderr).toContain('missing-entity.yaml')
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-MULTIFILE-023: Report source file for malformed YAML in array-element file', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))
        try {
          const tablesDir = join(dir, 'tables')
          await mkdir(tablesDir, { recursive: true })
          await writeFile(join(tablesDir, 'broken.yaml'), 'name: broken\nfields: [unclosed bracket')
          const mainPath = join(dir, 'app.yaml')
          await writeFile(
            mainPath,
            'name: array-malformed-ref-app\ntables:\n  - $ref: ./tables/broken.yaml'
          )
          const { exitCode, stderr } = await captureCliCommand('validate', [mainPath])
          expect(exitCode).toBe(1)
          expect(stderr).toContain('Failed to parse referenced file')
          expect(stderr).toContain('broken.yaml')
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-MULTIFILE-024: Re-validate as Valid after an array-element referenced file is edited (validate-only)', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))
        try {
          const tablesDir = join(dir, 'tables')
          await mkdir(tablesDir, { recursive: true })
          await writeFile(
            join(tablesDir, 'contacts.yaml'),
            'name: contacts\nfields:\n  - name: email\n    type: email'
          )
          const mainPath = join(dir, 'app.yaml')
          await writeFile(
            mainPath,
            'name: array-watch-app\ntables:\n  - $ref: ./tables/contacts.yaml'
          )
          const { exitCode: initialExitCode } = await captureCliCommand('validate', [mainPath])
          expect(initialExitCode).toBe(0)
          await writeFile(
            join(tablesDir, 'contacts.yaml'),
            'name: contacts\nfields:\n  - name: email\n    type: email\n  - name: phone\n    type: single_line_text'
          )
          const { exitCode, stdout } = await captureCliCommand('validate', [mainPath])
          expect(exitCode).toBe(0)
          expect(stdout).toContain('Valid')
        } finally {
          await rm(dir, { recursive: true, force: true })
        }
      })

      {
        const { tempDir } =
          await test.step('CLI-MULTIFILE-REGRESSION-2: a pricing site places its templates by name across split files, and a typo is refused', async () => {
            const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-multifile-'))

            return { tempDir }
          })

        try {
          await test.step('CLI-MULTIFILE-025: Place a template by bare $ref in a single-file config', async () => {
            const singlePath = join(tempDir, 'single.yaml')
            await writeFile(
              singlePath,
              [
                'name: pricing-site',
                'components:',
                '  - name: trust-strip',
                '    type: container',
                '    children:',
                "      - { type: text, content: 'No card required. Cancel anytime.' }",
                'pages:',
                '  - name: pricing',
                '    path: /pricing',
                '    components:',
                '      - $ref: trust-strip',
              ].join('\n')
            )
            const { exitCode, stdout, stderr } = await captureCliCommand('validate', [singlePath])
            expect(stderr).not.toContain('Referenced file not found')
            expect(exitCode).toBe(0)
            expect(stdout).toContain('Valid')
          })

          const siteDir = join(tempDir, 'site')
          await mkdir(join(siteDir, 'config', 'pages', 'partials'), { recursive: true })
          await mkdir(join(siteDir, 'config', 'shared'), { recursive: true })
          await writeFile(
            join(siteDir, 'config', 'components.yaml'),
            [
              '- name: trust-strip',
              '  type: container',
              '  children:',
              "    - { type: text, content: 'No card required. Cancel anytime.' }",
              '- name: plan-card',
              '  type: container',
              '  children:',
              "    - { type: text, props: { level: h2 }, content: '$plan' }",
              "    - { type: text, content: '$price' }",
            ].join('\n')
          )
          await writeFile(
            join(siteDir, 'config', 'pages', '_site-header.yaml'),
            [
              'type: container',
              'element: header',
              'children:',
              "  - { type: text, content: 'Northwind Studio' }",
            ].join('\n')
          )
          await writeFile(
            join(siteDir, 'config', 'pages', '_site-footer.yaml'),
            [
              'type: container',
              'element: footer',
              'children:',
              "  - { type: text, content: '© 2026 Northwind Studio' }",
            ].join('\n')
          )
          await writeFile(
            join(siteDir, 'config', 'shared', '_announcement.yaml'),
            ['type: text', "content: 'Spring offer: two months free on yearly plans'"].join('\n')
          )
          await writeFile(
            join(siteDir, 'config', 'pages', 'partials', 'hero.json'),
            JSON.stringify({
              type: 'text',
              props: { level: 'h1' },
              content: 'Plans for small studios',
            })
          )
          await writeFile(
            join(siteDir, 'config', 'pages', 'pricing.yaml'),
            [
              'name: pricing',
              'path: /pricing',
              'components:',
              '  - $ref: ./_site-header.yaml',
              '  - $ref: ../shared/_announcement.yaml',
              '  - $ref: ./partials/hero.json',
              '  - $ref: plan-card',
              '    vars:',
              '      plan: Team',
              "      price: '29 € per month'",
              '  - $ref: trust-strip',
              '  - $ref: _site-footer.yaml',
            ].join('\n')
          )
          const sitePath = join(siteDir, 'app.yaml')
          await writeFile(
            sitePath,
            [
              'name: studio-site',
              'components:',
              '  $ref: ./config/components.yaml',
              'pages:',
              '  - $ref: ./config/pages/pricing.yaml',
            ].join('\n')
          )

          await test.step('CLI-MULTIFILE-026: Place templates by name from a page partial, with and without vars', async () => {
            const { exitCode, stdout, stderr } = await captureCliCommand('validate', [sitePath])
            expect(stderr).not.toContain('Referenced file not found')
            expect(exitCode).toBe(0)
            expect(stdout).toContain('Valid')
          })

          const server = await startCliWithConfigFile(sitePath, { port: 0 })
          try {
            await page.goto(`${server.url}/pricing`)

            await test.step('CLI-MULTIFILE-026: Render the placed templates', async () => {
              const planCard = page.locator('[data-testid="component-plan-card"]')
              await expect(planCard.getByRole('heading', { level: 2 })).toHaveText('Team')
              await expect(planCard).toContainText('29 € per month')
              await expect(page.locator('[data-testid="component-trust-strip"]')).toHaveText(
                'No card required. Cancel anytime.'
              )
            })

            await test.step('CLI-MULTIFILE-027: Keep resolving every path-shaped $ref as a file', async () => {
              await expect(page.locator('header')).toContainText('Northwind Studio')
              await expect(
                page.getByText('Spring offer: two months free on yearly plans')
              ).toBeVisible()
              await expect(page.getByRole('heading', { level: 1 })).toHaveText(
                'Plans for small studios'
              )
              await expect(page.locator('footer')).toContainText('© 2026 Northwind Studio')
            })
          } finally {
            await server.cleanup()
          }

          await test.step('CLI-MULTIFILE-028: Refuse a bare $ref naming no template, naming both readings', async () => {
            const typoPath = join(tempDir, 'typo.yaml')
            await writeFile(
              typoPath,
              [
                'name: pricing-site',
                'components:',
                '  - name: plan-card',
                '    type: container',
                '    children:',
                "      - { type: text, content: 'Team' }",
                'pages:',
                '  - name: pricing',
                '    path: /pricing',
                '    components:',
                '      - $ref: plan-crad',
              ].join('\n')
            )
            const { exitCode, stdout, stderr } = await captureCliCommand('validate', [typoPath])
            const output = `${stdout}\n${stderr}`
            expect(exitCode).not.toBe(0)
            expect(output).toContain('plan-crad')
            expect(output).toContain('app.components')
            expect(output).toContain('./plan-crad.yaml')
          })
        } finally {
          await rm(tempDir, { recursive: true, force: true })
        }
      }

      {
        const { root, site, configPath, cleanup } = await writeBakery()
        try {
          const bundleDir = await expectPagesExport(configPath, root)

          await test.step('CLI-MULTIFILE-029: Write a page edit on its line of the page partial, naming its file and position', async () => {
            const pristine = await filesOf(site)
            const unedited = await expectPageReport(canvasOf(bundleDir), configPath, ['--write'])
            expect(unedited.written?.bytes).toBe(0)
            await rewriteBoard(bundleDir, 'menu', MENU_INTRO, 'Sourdough and rye every day.')
            const dryRun = await importPages(canvasOf(bundleDir), configPath)
            expect(dryRun.stdout).toContain('config/pages/menu.yaml')
            const report = await expectPageReport(canvasOf(bundleDir), configPath, ['--write'])
            expect(reportPage(report, 'menu').changes).toEqual([
              expect.objectContaining({
                node: 'menu:/components/0',
                file: 'config/pages/menu.yaml',
                pathInFile: '/components/0/content',
              }),
            ])
            expect(changedLines(pristine, await filesOf(site))).toEqual({
              'config/pages/menu.yaml': ['    content: Sourdough and rye every day.'],
            })
            const again = await expectPageReport(canvasOf(bundleDir), configPath, ['--write'])
            expect(again.written?.bytes).toBe(0)
          })

          await test.step('CLI-MULTIFILE-030: Write translated copy on its key line of the language file', async () => {
            const pristine = await filesOf(site)
            await rewriteBoard(bundleDir, 'home', HOME_TAGLINE, 'Bread baked at dawn, every day.')
            const report = await expectPageReport(canvasOf(bundleDir), configPath, ['--write'])
            expect(reportPage(report, 'home').translations).toEqual([
              expect.objectContaining({ file: 'config/i18n/en.yaml', pathInFile: '/home.tagline' }),
            ])
            expect(changedLines(pristine, await filesOf(site))).toEqual({
              'config/i18n/en.yaml': ['home.tagline: Bread baked at dawn, every day.'],
            })
          })

          await test.step('CLI-MULTIFILE-031: Write a shared fragment once when every board agrees, refuse when they differ', async () => {
            const pristine = await filesOf(site)
            await rewriteBoard(bundleDir, 'home', OPENING_HOURS, 'Open daily from 7 am to 3 pm.')
            const disagreeing = await importPages(canvasOf(bundleDir), configPath, ['--write'])
            expect(disagreeing.exitCode).toBe(1)
            expect(disagreeing.stderr).toContain('config/fragments/opening-hours.yaml')
            expect(disagreeing.stderr).toContain('menu')
            expect(await filesOf(site)).toEqual(pristine)
            await rewriteBoard(bundleDir, 'menu', OPENING_HOURS, 'Open daily from 7 am to 3 pm.')
            await expectPageReport(canvasOf(bundleDir), configPath, ['--write'])
            expect(changedLines(pristine, await filesOf(site))).toEqual({
              'config/fragments/opening-hours.yaml': ['content: Open daily from 7 am to 3 pm.'],
            })
          })

          await test.step('CLI-MULTIFILE-033: Write a token colour into the JSON partial holding it', async () => {
            const pristine = await filesOf(site)
            const project = join(bundleDir, 'adapters', 'claude-design', 'project')
            await setProjectColour(join(project, 'tokens.json'), 'primary', 'light', '#6f3a1f')
            const result = await captureCliCommand('design-system', [
              'import',
              project,
              '--config',
              configPath,
              '--write',
              '--json',
            ])
            expect(result.exitCode, result.stdout + result.stderr).toBe(0)
            const report = JSON.parse(result.stdout) as DesignSystemImportReport
            expect(report.changes).toEqual([
              expect.objectContaining({ file: 'config/colors.json', pathInFile: '/primary' }),
            ])
            expect(changedLines(pristine, await filesOf(site))).toEqual({
              'config/colors.json': ['  "primary": "#6f3a1f",'],
            })
          })

          const fresh = await expectPagesExport(configPath, root, 'design-system-again')

          await test.step('CLI-MULTIFILE-035: Refuse a result failing validation in one partial before any file is written', async () => {
            const pristine = await filesOf(site)
            await editFigmaPage(fresh, 'home', (document) => {
              layerOf(boardOf(document, 'base'), 'home:/components/0').characters =
                'The Corner Bakery, since 1987'
            })
            await editFigmaPage(fresh, 'menu', (document) => {
              layerOf(boardOf(document, 'base'), 'menu:/components/1').componentProperties = {
                variant: 'outline',
                size: 'huge',
              }
            })
            const refused = await importPages(figmaPagesOf(fresh), configPath, ['--write'])
            expect(refused.exitCode).toBe(1)
            expect(refused.stderr).toContain('huge')
            expect(await filesOf(site)).toEqual(pristine)
            await editFigmaPage(fresh, 'menu', (document) => {
              layerOf(boardOf(document, 'base'), 'menu:/components/1').componentProperties = {
                variant: 'outline',
                size: 'sm',
              }
            })
            const accepted = await importPages(figmaPagesOf(fresh), configPath, ['--write'])
            expect(accepted.exitCode, accepted.stdout + accepted.stderr).toBe(0)
            expect(changedLines(pristine, await filesOf(site))).toEqual({
              'config/pages/home.yaml': ['    content: The Corner Bakery, since 1987'],
            })
          })

          await test.step('CLI-MULTIFILE-032: Keep the include of a fragment when a node beside it is removed', async () => {
            const pristine = await filesOf(site)
            await editFigmaPage(fresh, 'home', (document) => {
              const { list, index } = parentListOf(boardOf(document, 'base'), 'home:/components/0')
              list.splice(index, 1)
            })
            const report = await expectPageReport(figmaPagePath(fresh, 'home'), configPath, [
              '--write',
            ])
            expect(reportPage(report, 'home').removed).toEqual(['home:/components/0'])
            const after = await filesOf(site)
            const home = after.get('config/pages/home.yaml') ?? ''
            expect(home.startsWith('# The landing page\n')).toBe(true)
            expect(home).toContain('  - $ref: ../fragments/opening-hours.yaml')
            for (const [file, text] of pristine) {
              if (file !== 'config/pages/home.yaml') expect(after.get(file), file).toBe(text)
            }
            const validated = await captureCliCommand('validate', [configPath])
            expect(validated.exitCode, validated.stdout + validated.stderr).toBe(0)
          })
        } finally {
          await cleanup()
        }
      }

      await test.step('CLI-MULTIFILE-034: Refuse a value held by a partial outside the config folder, writing nothing', async () => {
        const { root, site, configPath, cleanup } = await writeBakery({ sharedHours: true })
        try {
          const bundleDir = await expectPagesExport(configPath, root)
          const pristine = await filesOf(site)
          await rewriteBoard(bundleDir, 'menu', MENU_INTRO, 'Sourdough and rye every day.')
          await rewriteBoard(bundleDir, 'home', OPENING_HOURS, 'Open daily from 7 am to 3 pm.')
          await rewriteBoard(bundleDir, 'menu', OPENING_HOURS, 'Open daily from 7 am to 3 pm.')
          const result = await importPages(canvasOf(bundleDir), configPath, ['--write'])
          expect(result.exitCode).toBe(1)
          expect(result.stderr).toContain('../../../shared/opening-hours.yaml')
          expect(result.stderr).toContain('outside')
          expect(await filesOf(site)).toEqual(pristine)
        } finally {
          await cleanup()
        }
      })

      await test.step('CLI-MULTIFILE-036: With --page, write only the named page and leave a page left out byte for byte', async () => {
        const { root, site, configPath, cleanup } = await writeBakery()
        try {
          const bundleDir = await expectPagesExport(configPath, root)
          const homeFile = join(site, 'config', 'pages', 'home.yaml')
          const home = await readFile(homeFile, 'utf-8')
          const titleBlock = [
            '  - type: text',
            '    key: title',
            '    element: h1',
            '    content: The Corner Bakery',
            '',
          ].join('\n')
          await writeFile(homeFile, home.replace(titleBlock, ''), 'utf-8')
          const pristine = await filesOf(site)
          await rewriteBoard(bundleDir, 'menu', MENU_INTRO, 'Sourdough and rye every day.')
          const dryRun = await importPages(canvasOf(bundleDir), configPath, ['--page', 'menu'])
          expect(dryRun.stdout).toContain('config/pages/menu.yaml')
          expect(dryRun.stdout).not.toContain('config/pages/home.yaml')
          const report = await expectPageReport(canvasOf(bundleDir), configPath, [
            '--page',
            'menu',
            '--write',
          ])
          expect(report.written?.files).toEqual([
            { file: 'config/pages/menu.yaml', bytes: expect.any(Number) },
          ])
          expect(changedLines(pristine, await filesOf(site))).toEqual({
            'config/pages/menu.yaml': ['    content: Sourdough and rye every day.'],
          })
        } finally {
          await cleanup()
        }
      })

      await test.step('CLI-MULTIFILE-037: Validate and start an app reading its design and a template from listed shared folders', async () => {
        const repo = await writeMonorepo({})
        try {
          await writeFile(
            repo.configPath,
            crmConfig(['../../brand-kit', '../../shared'], SHARED_BODY)
          )
          const validated = await captureCliCommand('validate', [repo.configPath])
          expect(validated.exitCode, `${validated.stdout}\n${validated.stderr}`).toBe(0)
          const server = await startCliWithConfigFile(repo.configPath, { port: 0 })
          try {
            await page.goto(server.url)
            await expect(page.locator('[data-testid="component-brand-footer"]')).toHaveText(
              'Northwind Traders, since 1998'
            )
          } finally {
            await server.cleanup()
          }
        } finally {
          await removeMonorepo(repo)
        }
      })

      await test.step('CLI-MULTIFILE-038: Refuse a $ref into an unlisted folder once shared folders are listed', async () => {
        const repo = await writeMonorepo({ 'drafts/design.yaml': BRAND_KIT_DESIGN })
        const body = ['design:', '  $ref: ../../drafts/design.yaml']
        try {
          await writeFile(repo.configPath, crmConfig(['../../brand-kit'], body))
          const refused = await captureCliCommand('validate', [repo.configPath])
          expect(refused.exitCode).not.toBe(0)
          expect(`${refused.stdout}\n${refused.stderr}`).toContain(
            join(repo.root, 'drafts', 'design.yaml')
          )
          await writeFile(repo.configPath, crmConfig([], body))
          expect((await captureCliCommand('validate', [repo.configPath])).exitCode).toBe(0)
        } finally {
          await removeMonorepo(repo)
        }
      })

      await test.step('CLI-MULTIFILE-039: Refuse a listed folder that is missing or contains the app, naming the entry', async () => {
        const repo = await writeMonorepo({})
        const body = ['pages:', '  - name: home', '    path: /', '    components: []']
        try {
          for (const entry of ['../../brand-kitt', '../..']) {
            await writeFile(repo.configPath, crmConfig([entry], body))
            const refused = await captureCliCommand('validate', [repo.configPath])
            expect(refused.exitCode).not.toBe(0)
            expect(`${refused.stdout}\n${refused.stderr}`).toContain(`"${entry}"`)
          }
        } finally {
          await removeMonorepo(repo)
        }
      })

      await test.step('CLI-MULTIFILE-040: Refuse sharedFolders reached through a $ref', async () => {
        const repo = await writeMonorepo({ 'brand-kit/folders.yaml': '- ../../brand-kit\n' })
        try {
          await writeFile(
            repo.configPath,
            ['name: crm', 'sharedFolders:', '  $ref: ../../brand-kit/folders.yaml', ''].join('\n')
          )
          const refused = await captureCliCommand('validate', [repo.configPath])
          expect(refused.exitCode).not.toBe(0)
          expect(`${refused.stdout}\n${refused.stderr}`).toContain('sharedFolders')
        } finally {
          await removeMonorepo(repo)
        }
      })

      await test.step('CLI-MULTIFILE-041: Refuse a $ref that leaves a listed folder through a symbolic link', async () => {
        const repo = await writeMonorepo({ 'secrets/connections.yaml': '- name: billing\n' })
        const secretFile = join(repo.root, 'secrets', 'connections.yaml')
        try {
          await symlink(secretFile, join(repo.root, 'brand-kit', 'connections.yaml'))
          await writeFile(repo.configPath, crmWithConnections('../../brand-kit/connections.yaml'))
          const refused = await captureCliCommand('validate', [repo.configPath])
          expect(refused.exitCode).not.toBe(0)
          expect(`${refused.stdout}\n${refused.stderr}`).toContain(secretFile)
        } finally {
          await removeMonorepo(repo)
        }
      })
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression) — the `$ref` template-name contract Covers
  // CLI-MULTIFILE-025..028. A sibling of CLI-MULTIFILE-REGRESSION.
  // ============================================================================
  // ============================================================================
  // WRITING BACK THROUGH `$ref` (CLI-MULTIFILE-029..035) `sovrium design-system
  // import --write` writes each value into the file that holds it: a page's own
  // partial, a fragment several pages include, the language file, the `design`
  // partial. The config is a small bakery site written one file per page, the
  // structure the manual recommends; the design bundle is exported beside the
  // project, never inside it, so a byte count of the project folder is a byte
  // count of the config.
  // ============================================================================

  test(
    'CLI-MULTIFILE-029: should write a page edit on its one line of the page partial, name the file and position of the change, and change nothing the second time',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The bakery, exported, and imported back unedited
      const { root, site, configPath, cleanup } = await writeBakery()
      try {
        const bundleDir = await expectPagesExport(configPath, root)
        const pristine = await filesOf(site)
        const unedited = await expectPageReport(canvasOf(bundleDir), configPath, ['--write'])
        expect(unedited.written?.bytes).toBe(0)
        expect(await filesOf(site)).toEqual(pristine)

        // AND: On the canvas, the menu's intro is rewritten
        await rewriteBoard(
          bundleDir,
          'menu',
          MENU_INTRO,
          'Sourdough, rye and pain au chocolat every day.'
        )

        // WHEN: The dry run, then the write
        const dryRun = await importPages(canvasOf(bundleDir), configPath)
        const report = await expectPageReport(canvasOf(bundleDir), configPath, ['--write'])

        // THEN: The dry run names the file the change lands in
        expect(dryRun.exitCode, dryRun.stdout + dryRun.stderr).toBe(0)
        expect(dryRun.stdout).toContain('config/pages/menu.yaml')

        // AND: The change names its file and its position in that file
        expect(reportPage(report, 'menu').changes).toEqual([
          {
            node: 'menu:/components/0',
            property: 'content',
            before: MENU_INTRO,
            after: 'Sourdough, rye and pain au chocolat every day.',
            file: 'config/pages/menu.yaml',
            pathInFile: '/components/0/content',
          },
        ])
        expect(report.written?.files).toEqual([
          { file: 'config/pages/menu.yaml', bytes: expect.any(Number) },
        ])

        // AND: menu.yaml differs on the intro's line only; the config and every
        // other partial keep their bytes
        const after = await filesOf(site)
        expect(changedLines(pristine, after)).toEqual({
          'config/pages/menu.yaml': ['    content: Sourdough, rye and pain au chocolat every day.'],
        })

        // AND: The config validates, and a second write changes nothing
        const validated = await captureCliCommand('validate', [configPath])
        expect(validated.exitCode, validated.stdout + validated.stderr).toBe(0)
        const again = await expectPageReport(canvasOf(bundleDir), configPath, ['--write'])
        expect(again.written?.bytes).toBe(0)
        expect(await filesOf(site)).toEqual(after)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-MULTIFILE-030: should write an edit to translated copy on its key line of the language file the config includes',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The bakery, exported; on the canvas the home tagline, which the
      // page takes from `$t:home.tagline`, is rewritten
      const { root, site, configPath, cleanup } = await writeBakery()
      try {
        const bundleDir = await expectPagesExport(configPath, root)
        const pristine = await filesOf(site)
        await rewriteBoard(bundleDir, 'home', HOME_TAGLINE, 'Bread baked at dawn, every day.')

        // WHEN: The canvas is written back
        const report = await expectPageReport(canvasOf(bundleDir), configPath, ['--write'])

        // THEN: The translation change is written in English and names the
        // language file and the key's position in it
        expect(reportPage(report, 'home').translations).toEqual([
          expect.objectContaining({
            key: '$t:home.tagline',
            before: HOME_TAGLINE,
            after: 'Bread baked at dawn, every day.',
            written: 'en',
            file: 'config/i18n/en.yaml',
            pathInFile: '/home.tagline',
          }),
        ])

        // AND: Only the key's line of en.yaml changed; the page keeps its key
        // and every other file keeps its bytes
        expect(changedLines(pristine, await filesOf(site))).toEqual({
          'config/i18n/en.yaml': ['home.tagline: Bread baked at dawn, every day.'],
        })
        const validated = await captureCliCommand('validate', [configPath])
        expect(validated.exitCode, validated.stdout + validated.stderr).toBe(0)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-MULTIFILE-031: should write a value of a file several pages include once when every board draws it the same, and refuse naming each page when they disagree',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The bakery, whose home and menu pages both include the
      // opening-hours fragment; on the canvas only the home board's hours change
      const { root, site, configPath, cleanup } = await writeBakery()
      try {
        const bundleDir = await expectPagesExport(configPath, root)
        const pristine = await filesOf(site)
        await rewriteBoard(bundleDir, 'home', OPENING_HOURS, 'Open daily from 7 am to 3 pm.')

        // WHEN: The canvas is written back
        const disagreeing = await importPages(canvasOf(bundleDir), configPath, ['--write'])

        // THEN: It is refused, naming the shared file and both pages, and no
        // file is written: writing it would make the menu board, still drawing
        // the old hours, an edit back on the next import
        expect(disagreeing.exitCode).toBe(1)
        expect(disagreeing.stderr).toContain('config/fragments/opening-hours.yaml')
        expect(disagreeing.stderr).toContain('home')
        expect(disagreeing.stderr).toContain('menu')
        expect(await filesOf(site)).toEqual(pristine)

        // GIVEN: The menu board now draws the same new hours
        await rewriteBoard(bundleDir, 'menu', OPENING_HOURS, 'Open daily from 7 am to 3 pm.')

        // WHEN: The canvas is written back
        const report = await expectPageReport(canvasOf(bundleDir), configPath, ['--write'])

        // THEN: Both pages report the change against the one shared file
        for (const [page, node] of [
          ['home', 'home:/components/2'],
          ['menu', 'menu:/components/2'],
        ] as const) {
          expect(reportPage(report, page).changes).toEqual([
            expect.objectContaining({
              node,
              property: 'content',
              after: 'Open daily from 7 am to 3 pm.',
              file: 'config/fragments/opening-hours.yaml',
              pathInFile: '/content',
            }),
          ])
        }

        // AND: The fragment changed on one line, written once; neither page's
        // file changed, and the next import of the same canvas changes nothing
        expect(changedLines(pristine, await filesOf(site))).toEqual({
          'config/fragments/opening-hours.yaml': ['content: Open daily from 7 am to 3 pm.'],
        })
        const next = await expectPageReport(canvasOf(bundleDir), configPath)
        expect(reportPage(next, 'home').changes).toEqual([])
        expect(reportPage(next, 'menu').changes).toEqual([])
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-MULTIFILE-032: should keep the include of a fragment in place when a node is removed from a page whose list includes it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The bakery, exported; in the Figma page the designer deletes the
      // home title, the node just above the included opening hours
      const { root, site, configPath, cleanup } = await writeBakery()
      try {
        const bundleDir = await expectPagesExport(configPath, root)
        const pristine = await filesOf(site)
        await editFigmaPage(bundleDir, 'home', (document) => {
          const { list, index } = parentListOf(boardOf(document, 'base'), 'home:/components/0')
          list.splice(index, 1)
        })

        // WHEN: The drawing is written back
        const report = await expectPageReport(figmaPagePath(bundleDir, 'home'), configPath, [
          '--write',
        ])

        // THEN: The title is reported removed, from home.yaml
        expect(reportPage(report, 'home').removed).toEqual(['home:/components/0'])
        expect(report.written?.files).toEqual([
          { file: 'config/pages/home.yaml', bytes: expect.any(Number) },
        ])

        // AND: home.yaml keeps its comment and its include of the fragment,
        // never the fragment's content in its place
        const after = await filesOf(site)
        const home = after.get('config/pages/home.yaml') ?? ''
        expect(home.startsWith('# The landing page\n')).toBe(true)
        expect(home).toContain('  - $ref: ../fragments/opening-hours.yaml')
        expect(home).not.toContain('The Corner Bakery')
        expect(home).not.toContain(OPENING_HOURS)

        // AND: Every other file keeps its bytes, the fragment included
        for (const [file, text] of pristine) {
          if (file !== 'config/pages/home.yaml') expect(after.get(file), file).toBe(text)
        }

        // AND: The config validates with the hours still last on the home
        // page, and a second write changes nothing
        const validated = await captureCliCommand('validate', [configPath])
        expect(validated.exitCode, validated.stdout + validated.stderr).toBe(0)
        const again = await expectPageReport(figmaPagePath(bundleDir, 'home'), configPath, [
          '--write',
        ])
        expect(again.written?.bytes).toBe(0)
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-MULTIFILE-033: should write a colour from a token import into the $ref partial that holds it, a JSON partial keeping its layout',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The bakery, whose `design` is a partial that includes its light
      // colours from colors.json; in the Claude Design project the light
      // primary is darkened
      const { root, site, configPath, cleanup } = await writeBakery()
      try {
        const bundleDir = await expectPagesExport(configPath, root)
        const pristine = await filesOf(site)
        const project = join(bundleDir, 'adapters', 'claude-design', 'project')
        await setProjectColour(join(project, 'tokens.json'), 'primary', 'light', '#6f3a1f')

        // WHEN: The token file is imported with --write
        const result = await captureCliCommand('design-system', [
          'import',
          project,
          '--config',
          configPath,
          '--write',
          '--json',
        ])

        // THEN: The change names colors.json and the colour's position in it
        expect(result.exitCode, result.stdout + result.stderr).toBe(0)
        const report = JSON.parse(result.stdout) as DesignSystemImportReport
        expect(report.changes).toEqual([
          {
            path: 'design.colors.primary',
            before: '#8a4b2a',
            after: '#6f3a1f',
            file: 'config/colors.json',
            pathInFile: '/primary',
          },
        ])
        expect(report.written?.files).toEqual([
          { file: 'config/colors.json', bytes: expect.any(Number) },
        ])

        // AND: colors.json changed on the primary's line only, in its own
        // indentation and key order; the config and design.yaml keep their bytes
        expect(changedLines(pristine, await filesOf(site))).toEqual({
          'config/colors.json': ['  "primary": "#6f3a1f",'],
        })

        // AND: The config validates, and the same import writes nothing again
        const validated = await captureCliCommand('validate', [configPath])
        expect(validated.exitCode, validated.stdout + validated.stderr).toBe(0)
        const again = await captureCliCommand('design-system', [
          'import',
          project,
          '--config',
          configPath,
          '--write',
        ])
        expect(again.exitCode, again.stdout + again.stderr).toBe(0)
        expect(changedLines(pristine, await filesOf(site))).toEqual({
          'config/colors.json': ['  "primary": "#6f3a1f",'],
        })
      } finally {
        await cleanup()
      }
    }
  )

  test(
    "CLI-MULTIFILE-034: should refuse a value held by a partial outside the config's folder, naming it, and write no file at all",
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The bakery, whose opening hours now come from a folder shared
      // with the shop's other sites, outside the site's folder
      const { root, site, configPath, cleanup } = await writeBakery({ sharedHours: true })
      try {
        const bundleDir = await expectPagesExport(configPath, root)
        const pristine = await filesOf(site)
        const sharedBefore = await readFile(join(root, 'shared', 'opening-hours.yaml'), 'utf-8')

        // AND: On the canvas, the menu intro is rewritten and both boards draw
        // new hours
        await rewriteBoard(bundleDir, 'menu', MENU_INTRO, 'Sourdough and rye every day.')
        await rewriteBoard(bundleDir, 'home', OPENING_HOURS, 'Open daily from 7 am to 3 pm.')
        await rewriteBoard(bundleDir, 'menu', OPENING_HOURS, 'Open daily from 7 am to 3 pm.')

        // WHEN: The canvas is written back
        const result = await importPages(canvasOf(bundleDir), configPath, ['--write'])

        // THEN: It is refused, naming the shared file as the config spells it
        // and that it is outside the config's folder
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('../../../shared/opening-hours.yaml')
        expect(result.stderr).toContain('outside')

        // AND: Nothing was written, the intro edit included, and the shared
        // file is untouched
        expect(await filesOf(site)).toEqual(pristine)
        expect(await readFile(join(root, 'shared', 'opening-hours.yaml'), 'utf-8')).toBe(
          sharedBefore
        )
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-MULTIFILE-035: should refuse a result that fails validation in one partial before any file is written, an edit valid in another partial included',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The bakery, exported; in the Figma pages the home title is
      // rewritten, a valid edit of home.yaml, and the menu's order button is
      // given a size a button does not have
      const { root, site, configPath, cleanup } = await writeBakery()
      try {
        const bundleDir = await expectPagesExport(configPath, root)
        const pristine = await filesOf(site)
        await editFigmaPage(bundleDir, 'home', (document) => {
          layerOf(boardOf(document, 'base'), 'home:/components/0').characters =
            'The Corner Bakery, since 1987'
        })
        await editFigmaPage(bundleDir, 'menu', (document) => {
          layerOf(boardOf(document, 'base'), 'menu:/components/1').componentProperties = {
            variant: 'outline',
            size: 'huge',
          }
        })

        // WHEN: Both drawings are written back in one run
        const result = await importPages(figmaPagesOf(bundleDir), configPath, ['--write'])

        // THEN: It is refused with the validator's finding
        expect(result.exitCode).toBe(1)
        expect(result.stderr).toContain('huge')

        // AND: No file was written: not menu.yaml, and not home.yaml either
        expect(await filesOf(site)).toEqual(pristine)

        // GIVEN: The order button is given back its size, the title edit kept
        await editFigmaPage(bundleDir, 'menu', (document) => {
          layerOf(boardOf(document, 'base'), 'menu:/components/1').componentProperties = {
            variant: 'outline',
            size: 'sm',
          }
        })

        // WHEN: Both drawings are written back again
        const accepted = await importPages(figmaPagesOf(bundleDir), configPath, ['--write'])

        // THEN: The title edit is written, on its line of home.yaml only
        expect(accepted.exitCode, accepted.stdout + accepted.stderr).toBe(0)
        expect(changedLines(pristine, await filesOf(site))).toEqual({
          'config/pages/home.yaml': ['    content: The Corner Bakery, since 1987'],
        })
      } finally {
        await cleanup()
      }
    }
  )

  test(
    'CLI-MULTIFILE-036: with --page, should write only the named page, exactly the files its dry run lists, and leave a page left out byte for byte even when the config has since changed its structure',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The bakery, exported; afterwards the home page drops its title
      // in the config, so the home board now draws a node the page no longer has
      const { root, site, configPath, cleanup } = await writeBakery()
      try {
        const bundleDir = await expectPagesExport(configPath, root)
        const homeFile = join(site, 'config', 'pages', 'home.yaml')
        const home = await readFile(homeFile, 'utf-8')
        const titleBlock = [
          '  - type: text',
          '    key: title',
          '    element: h1',
          '    content: The Corner Bakery',
          '',
        ].join('\n')
        expect(home).toContain(titleBlock)
        await writeFile(homeFile, home.replace(titleBlock, ''), 'utf-8')
        const reshaped = await captureCliCommand('validate', [configPath])
        expect(reshaped.exitCode, reshaped.stdout + reshaped.stderr).toBe(0)
        const pristine = await filesOf(site)

        // AND: On the canvas, only the menu intro is rewritten
        await rewriteBoard(bundleDir, 'menu', MENU_INTRO, 'Sourdough and rye every day.')

        // WHEN: The menu alone is imported, as a dry run
        const dryRun = await importPages(canvasOf(bundleDir), configPath, ['--page', 'menu'])

        // THEN: The dry run lists the menu file and no other page's file
        expect(dryRun.exitCode, dryRun.stdout + dryRun.stderr).toBe(0)
        expect(dryRun.stdout).toContain('config/pages/menu.yaml')
        expect(dryRun.stdout).not.toContain('config/pages/home.yaml')
        expect(await filesOf(site)).toEqual(pristine)

        // WHEN: The menu alone is written
        const report = await expectPageReport(canvasOf(bundleDir), configPath, [
          '--page',
          'menu',
          '--write',
        ])

        // THEN: The write holds exactly what the dry run listed: the menu file
        expect(report.pages.map((page) => page.name)).toEqual(['menu'])
        expect(report.written?.files).toEqual([
          { file: 'config/pages/menu.yaml', bytes: expect.any(Number) },
        ])

        // AND: The intro changed on its one line; home.yaml keeps the bytes the
        // config gave it, its title still gone, and every other file is untouched
        const after = await filesOf(site)
        expect(changedLines(pristine, after)).toEqual({
          'config/pages/menu.yaml': ['    content: Sourdough and rye every day.'],
        })
        expect(after.get('config/pages/home.yaml')).not.toContain('The Corner Bakery')

        // AND: The config still validates
        const validated = await captureCliCommand('validate', [configPath])
        expect(validated.exitCode, validated.stdout + validated.stderr).toBe(0)
      } finally {
        await cleanup()
      }
    }
  )
  // ============================================================================
  // SHARED FOLDERS (CLI-MULTIFILE-037..041)
  // An app lists, under `sharedFolders`, the folders outside its own that it
  // may read. Every command then accepts a `$ref` into a listed folder and
  // refuses every other file outside the app.
  // ============================================================================

  test(
    'CLI-MULTIFILE-037: should validate and start an app that reads its design and a template from listed shared folders',
    { tag: ['@spec', '@domain:cli'] },
    async ({ page }) => {
      // GIVEN: the crm app of a monorepo, listing the brand kit and the shared
      //        config, taking its design tokens from the kit and placing the
      //        shared footer template on its home page
      const repo = await writeMonorepo({})
      await writeFile(repo.configPath, crmConfig(['../../brand-kit', '../../shared'], SHARED_BODY))

      try {
        // WHEN: the config is validated
        const validated = await captureCliCommand('validate', [repo.configPath])

        // THEN: it is valid
        expect(validated.exitCode, `${validated.stdout}\n${validated.stderr}`).toBe(0)
        expect(validated.stdout).toContain('Valid')

        // WHEN: the app is started and its home page opened
        const server = await startCliWithConfigFile(repo.configPath, { port: 0 })
        try {
          await page.goto(server.url)

          // THEN: the footer comes from the shared template
          await expect(page.locator('[data-testid="component-brand-footer"]')).toHaveText(
            'Northwind Traders, since 1998'
          )

          // AND: the primary colour comes from the brand kit's tokens
          const primary = await page
            .locator('html')
            .evaluate((el) => getComputedStyle(el).getPropertyValue('--color-primary'))
          expect(primary.trim().toLowerCase()).toBe('#1d4ed8')
        } finally {
          await server.cleanup()
        }
      } finally {
        await removeMonorepo(repo)
      }
    }
  )

  test(
    'CLI-MULTIFILE-038: should refuse a $ref into a folder the app does not list once it lists shared folders',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a monorepo with a `drafts/` folder beside the brand kit, and a
      //        crm config that takes its design from the drafts
      const repo = await writeMonorepo({ 'drafts/design.yaml': BRAND_KIT_DESIGN })
      const draftsDesign = join(repo.root, 'drafts', 'design.yaml')
      const body = ['design:', '  $ref: ../../drafts/design.yaml']

      try {
        // WHEN: the config lists only the brand kit and is validated
        await writeFile(repo.configPath, crmConfig(['../../brand-kit'], body))
        const refused = await captureCliCommand('validate', [repo.configPath])

        // THEN: it is refused, naming the outside file
        expect(refused.exitCode).not.toBe(0)
        expect(`${refused.stdout}\n${refused.stderr}`).toContain(draftsDesign)

        // WHEN: the same config lists no shared folder at all
        await writeFile(repo.configPath, crmConfig([], body))
        const legacy = await captureCliCommand('validate', [repo.configPath])

        // THEN: it validates: the limit applies only once a folder is listed
        expect(legacy.exitCode, `${legacy.stdout}\n${legacy.stderr}`).toBe(0)
        expect(legacy.stdout).toContain('Valid')
      } finally {
        await removeMonorepo(repo)
      }
    }
  )

  test(
    'CLI-MULTIFILE-039: should refuse a listed folder that is absolute, missing, contains the app, or sits inside another listed folder',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the crm app of a monorepo whose brand kit holds a `tokens/`
      //        subfolder, and a body that reads nothing outside the app
      const repo = await writeMonorepo({ 'brand-kit/tokens/colors.yaml': BRAND_KIT_DESIGN })
      const body = ['pages:', '  - name: home', '    path: /', '    components: []']
      const validateWith = async (folders: readonly string[]) => {
        await writeFile(repo.configPath, crmConfig(folders, body))
        const result = await captureCliCommand('validate', [repo.configPath])
        return { exitCode: result.exitCode, output: `${result.stdout}\n${result.stderr}` }
      }

      try {
        // WHEN: the list names the brand kit by an absolute path
        const absolute = await validateWith([join(repo.root, 'brand-kit')])
        // THEN: it is refused, naming the entry
        expect(absolute.exitCode).not.toBe(0)
        expect(absolute.output).toContain(join(repo.root, 'brand-kit'))

        // WHEN: the list names a folder that does not exist
        const missing = await validateWith(['../../brand-kitt'])
        // THEN: it is refused, naming the entry
        expect(missing.exitCode).not.toBe(0)
        expect(missing.output).toContain('../../brand-kitt')

        // WHEN: the list names the monorepo root, which contains the app
        const ancestor = await validateWith(['../..'])
        // THEN: it is refused, naming the entry
        expect(ancestor.exitCode).not.toBe(0)
        expect(ancestor.output).toContain('../..')

        // WHEN: the list names the brand kit and a folder inside it
        const nested = await validateWith(['../../brand-kit', '../../brand-kit/tokens'])
        // THEN: it is refused, naming the inner entry
        expect(nested.exitCode).not.toBe(0)
        expect(nested.output).toContain('../../brand-kit/tokens')

        // AND: the brand kit alone is accepted, so the refusals above are about
        //      the entries and not about listing a folder at all
        const accepted = await validateWith(['../../brand-kit'])
        expect(accepted.exitCode, accepted.output).toBe(0)
      } finally {
        await removeMonorepo(repo)
      }
    }
  )

  test(
    'CLI-MULTIFILE-040: should refuse sharedFolders reached through a $ref',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a crm config that takes its list of shared folders from a file
      //        inside the brand kit, and reads its design from the kit
      const repo = await writeMonorepo({ 'brand-kit/folders.yaml': '- ../../brand-kit\n' })
      await writeFile(
        repo.configPath,
        [
          'name: crm',
          'sharedFolders:',
          '  $ref: ../../brand-kit/folders.yaml',
          'design:',
          '  $ref: ../../brand-kit/design.yaml',
          '',
        ].join('\n')
      )

      try {
        // WHEN: the config is validated
        const refused = await captureCliCommand('validate', [repo.configPath])
        const output = `${refused.stdout}\n${refused.stderr}`

        // THEN: it is refused, saying the list is written in the root config
        expect(refused.exitCode).not.toBe(0)
        expect(output).toContain('sharedFolders')
        expect(output).toContain(repo.configPath)

        // AND: the same list written in the root config is accepted
        await writeFile(
          repo.configPath,
          crmConfig(['../../brand-kit'], ['design:', '  $ref: ../../brand-kit/design.yaml'])
        )
        const accepted = await captureCliCommand('validate', [repo.configPath])
        expect(accepted.exitCode, `${accepted.stdout}\n${accepted.stderr}`).toBe(0)
      } finally {
        await removeMonorepo(repo)
      }
    }
  )

  test(
    'CLI-MULTIFILE-041: should refuse a $ref that leaves a listed folder by ../ or through a symbolic link',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a monorepo whose `secrets/` folder holds a connections file, and
      //        a brand kit holding a symbolic link to that file
      const repo = await writeMonorepo({
        'secrets/connections.yaml': [
          '- name: billing',
          '  type: bearer',
          '  props:',
          '    token: northwind-live-7f3a91',
          '',
        ].join('\n'),
      })
      const secretFile = join(repo.root, 'secrets', 'connections.yaml')
      await symlink(secretFile, join(repo.root, 'brand-kit', 'connections.yaml'))

      try {
        // WHEN: a $ref climbs out of the brand kit with ../
        await writeFile(
          repo.configPath,
          crmWithConnections('../../brand-kit/../secrets/connections.yaml')
        )
        const climbed = await captureCliCommand('validate', [repo.configPath])
        const climbedOutput = `${climbed.stdout}\n${climbed.stderr}`

        // THEN: it is refused, naming the file, and the token is never printed
        expect(climbed.exitCode).not.toBe(0)
        expect(climbedOutput).toContain(secretFile)
        expect(climbedOutput).not.toContain('northwind-live-7f3a91')

        // WHEN: a $ref names the link inside the brand kit
        await writeFile(repo.configPath, crmWithConnections('../../brand-kit/connections.yaml'))
        const linked = await captureCliCommand('validate', [repo.configPath])
        const linkedOutput = `${linked.stdout}\n${linked.stderr}`

        // THEN: it is refused too: the link's real path is outside the kit
        expect(linked.exitCode).not.toBe(0)
        expect(linkedOutput).toContain(secretFile)
        expect(linkedOutput).not.toContain('northwind-live-7f3a91')
      } finally {
        await removeMonorepo(repo)
      }
    }
  )
})
