/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { templatesDir } from '@/specs/fixtures/templates'
import { parseTemplateVendors, TEMPLATE_VENDORS_FILE } from '../../scripts/lib/template-vendors'

/**
 * E2E Tests for the `sovrium templates` CLI command
 *
 * Source: docs/user-stories/as-developer/cli/templates-command.md
 *
 * The verb lists the templates the binary embeds, read out of the binary, so a
 * site pinning a Sovrium version can check its template gallery against that
 * version without fetching a source tree.
 *
 * THE ORACLE IS THE CATALOGUE FILE, NOT THE VERB. Every criterion compares what
 * the verb prints with `src/templates/catalog.json` read straight off the tree — the
 * same file the build embeds — so a verb that printed a hard-coded or stale list
 * fails here instead of agreeing with itself.
 *
 * EVERY ABSENCE HAS A PRESENCE BESIDE IT. "None is headless" is asserted as a
 * presence: every row carries `headless: false`, so a verb that omits the key
 * fails, and the human list carries no `(headless)` mark.
 */

const TEMPLATES_DIR = templatesDir()

/** The exact key set of one `--json` row, sorted. */
const ROW_KEYS = [
  'archetype',
  'category',
  'description',
  'headless',
  'importFrom',
  'jobs',
  'name',
  'replaces',
  'repository',
  'slug',
  'topics',
] as const

/**
 * Where a template's files can be read: its directory in the public Sovrium
 * repository, at the tag of the binary that lists it. The starter included.
 */
function expectedRepository(slug: string, engine: string): string {
  return `https://github.com/sovrium/sovrium/tree/v${engine}/src/templates/${slug}`
}

interface CatalogEntry {
  readonly name: string
  readonly description: string
  readonly category: string
  readonly topics: readonly string[]
  readonly headless?: boolean
  readonly archetype?: string
  readonly importFrom?: readonly string[]
  readonly replaces?: readonly string[]
}

interface TemplatesDocument {
  readonly format: unknown
  readonly schemaVersion: unknown
  readonly engine: unknown
  readonly templates: ReadonlyArray<Record<string, unknown>>
}

/** The catalogue as the build embeds it, in its key order (the gallery order). */
function readCatalog(): ReadonlyArray<readonly [string, CatalogEntry]> {
  const raw = JSON.parse(readFileSync(join(TEMPLATES_DIR, 'catalog.json'), 'utf-8')) as Record<
    string,
    CatalogEntry
  >
  return Object.entries(raw)
}

/** Run `sovrium templates --json` and parse its stdout as ONE document. */
async function listAsJson(options?: {
  readonly cwd?: string
  readonly clearEnv?: boolean
}): Promise<{ readonly document: TemplatesDocument; readonly stderr: string }> {
  const { stdout, stderr, exitCode } = await captureCliCommand('templates', ['--json'], options)
  expect(exitCode, `sovrium templates --json failed:\n${stderr}`).toBe(0)
  // The whole of stdout must parse: a notice printed beside the document would
  // make every `| jq` pipeline a consumer writes fail.
  return { document: JSON.parse(stdout) as TemplatesDocument, stderr }
}

/** True when a line of the human list is the line OF `slug` (it opens with it). */
function startsWithSlug(line: string, slug: string): boolean {
  return line.trimStart().startsWith(`${slug} `)
}

/** CLI-TEMPLATES-001: every catalogue slug has a line naming it, its name and its description. */
function expectEveryTemplateListed(stdout: string): void {
  const lines = stdout.split('\n')
  const catalog = readCatalog()
  expect(catalog.length, 'the catalogue lists no template').toBeGreaterThan(10)
  for (const [slug, entry] of catalog) {
    const line = lines.find((candidate) => startsWithSlug(candidate, slug))
    expect(line, `no line names ${slug}`).toBeDefined()
    expect(line, `${slug} is listed without its name`).toContain(entry.name)
    expect(line, `${slug} is listed without its description`).toContain(entry.description)
  }
  // AND: the list says what to do next with a slug
  expect(stdout).toContain('sovrium init')
  expect(stdout).toContain('--template')
}

/** CLI-TEMPLATES-002: the envelope and the eleven typed keys of every row. */
function expectJsonContract(document: TemplatesDocument): void {
  expect(document.format).toBe('sovrium-templates')
  expect(document.schemaVersion).toBe(1)
  expect(typeof document.engine).toBe('string')
  expect(Array.isArray(document.templates)).toBe(true)

  const catalog = new Map(readCatalog())
  expect(document.templates).toHaveLength(catalog.size)
  for (const row of document.templates) {
    const slug = String(row['slug'])
    const entry = catalog.get(slug)
    expect(entry, `${slug} is not a catalogue template`).toBeDefined()
    expect(Object.keys(row).toSorted(), slug).toEqual([...ROW_KEYS])
    expect(row['name'], slug).toBe(entry?.name)
    expect(row['description'], slug).toBe(entry?.description)
    expect(row['category'], slug).toBe(entry?.category)
    expect(row['topics'], slug).toEqual(entry?.topics)
    expect(typeof row['headless'], `${slug} headless must be a boolean`).toBe('boolean')
    expect(row['repository'], slug).toBe(expectedRepository(slug, String(document.engine)))
    // AND: the directory it names is the template's own in this tree
    expect(existsSync(join(TEMPLATES_DIR, slug, 'app.yaml')), `${slug} has no directory`).toBe(true)
    // The three catalogue-optional keys are always written: the entry's own
    // value, or its empty value when the entry leaves the key out.
    expect(row['archetype'], slug).toBe(entry?.archetype ?? null)
    expect(row['importFrom'], slug).toEqual(entry?.importFrom ?? [])
    expect(row['replaces'], slug).toEqual(entry?.replaces ?? [])
  }
  // A control on the repository rule: the starter is in the catalogue, so the
  // rule is exercised on it too, with no exception of its own.
  expect(catalog.has('hello-world'), 'the catalogue holds no starter').toBe(true)
}

/** CLI-TEMPLATES-003: rows in catalogue key order, never sorted. */
function expectCatalogOrder(document: TemplatesDocument): void {
  const order = readCatalog().map(([slug]) => slug)
  expect(document.templates.map((row) => row['slug'])).toEqual(order)
  // A control on the claim itself: the catalogue order is not alphabetical, so
  // a verb that sorted its rows could not pass the line above by accident.
  expect(order).not.toEqual(order.toSorted())
}

/** CLI-TEMPLATES-004: every template the catalogue ships is a website, none headless. */
function expectNoneHeadless(document: TemplatesDocument, humanOutput: string): void {
  // Each row says so itself: the key is there, and false
  for (const row of document.templates) {
    expect(row['headless'], `${String(row['slug'])} headless`).toBe(false)
  }
  // AND: the human list marks no line
  expect(humanOutput.split('\n').filter((line) => line.includes('(headless)'))).toEqual([])
}

// ─── What each template does, by need (CLI-TEMPLATES-010) ────────────────────

/** The closed list of needs, in the order the desktop's ready-made door shows them. */
const NEEDS = ['sell', 'hire', 'plan', 'collect-answers', 'keep-track', 'automate', 'publish']

/** A template's plain name and sentence in one language. */
interface JobWords {
  readonly name: string
  readonly does: string
}

/** The `jobs` of a catalogue entry, read off the tree as the oracle. */
interface CatalogJobs {
  readonly need?: string
  readonly en: JobWords
  readonly fr: JobWords
}

/** The `jobs` of every catalogue entry, in catalogue order. */
function catalogJobs(): ReadonlyArray<readonly [string, CatalogJobs | undefined]> {
  const raw = JSON.parse(readFileSync(join(TEMPLATES_DIR, 'catalog.json'), 'utf-8')) as Record<
    string,
    { readonly jobs?: CatalogJobs }
  >
  return Object.entries(raw).map(([slug, entry]) => [slug, entry.jobs] as const)
}

/**
 * The tools no template may be named after, as their owners write them: the one
 * list the template build refuses names from. A template is named for its job,
 * so the catalogue itself no longer says which tools exist. Only the list is
 * shared with the build; `namesTool` below is this file's own matcher, so a
 * hole in the build's matcher does not pass here too.
 */
function toolNames(): readonly string[] {
  const text = readFileSync(join(process.cwd(), TEMPLATE_VENDORS_FILE), 'utf-8')
  return parseTemplateVendors(text).vendors.map((vendor) => vendor.name)
}

/** True when `text` holds `tool` as a whole word, spelled as the list spells it. */
function namesTool(text: string, tool: string): boolean {
  return new RegExp(
    `(^|[^\\p{L}])${tool.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}])`,
    'u'
  ).test(text)
}

/** The formal "you" as a word of its own; a hyphen joins a compound ("rendez-vous" is a noun). */
const FORMAL_YOU = /(?<![\p{L}-])(vous|votre|vos)(?![\p{L}-])/iu

/** CLI-TEMPLATES-010: every row carries the catalogue's jobs, need null when left out. */
function expectJobs(document: TemplatesDocument): void {
  const jobs = new Map(catalogJobs())
  const tools = toolNames()
  expect(tools.length, 'the vendor list names too few tools').toBeGreaterThan(10)
  const needsSeen = new Set<string>()
  for (const row of document.templates) {
    const slug = String(row['slug'])
    const entry = jobs.get(slug)
    expect(entry, `${slug} has no jobs in its catalogue entry`).toBeDefined()
    expect(row['jobs'], slug).toEqual({ need: entry?.need ?? null, en: entry?.en, fr: entry?.fr })
    const need = (row['jobs'] as { readonly need: string | null }).need
    if (need !== null) {
      expect(NEEDS, `${slug} names a need outside the closed list`).toContain(need)
      needsSeen.add(need)
    }
    for (const words of [entry?.en, entry?.fr]) {
      expect(words?.name.length ?? 0, `${slug} has no plain name`).toBeGreaterThan(0)
      expect(words?.does ?? '', `${slug} sentence`).toMatch(/\.$/)
      // AND: no tool's name, no figure, no price in what a person reads
      for (const text of [words?.name ?? '', words?.does ?? '']) {
        expect(text, slug).not.toMatch(/[0-9€$£]/)
        expect(
          tools.filter((tool) => namesTool(text, tool)),
          `${slug}: ${text}`
        ).toEqual([])
      }
    }
    // AND: the French says tu
    expect(`${entry?.fr.name} ${entry?.fr.does}`, slug).not.toMatch(FORMAL_YOU)
  }
  // AND: the starter is described, and not offered by need
  expect(
    (document.templates.find((row) => row['slug'] === 'hello-world')?.['jobs'] as { need: unknown })
      ?.need
  ).toBeNull()
  // AND: the door has something under most needs
  expect(needsSeen.size, 'the templates cover too few needs').toBeGreaterThanOrEqual(6)
  // A control on the formal-you oracle: the pronoun is caught, the compound noun is not
  expect('Envoyez-nous vos demandes').toMatch(FORMAL_YOU)
  expect('un rendez-vous').not.toMatch(FORMAL_YOU)
  // A control on the tool-name oracle: it catches every listed tool, and only as a word
  expect(tools.filter((tool) => !namesTool(`Move your ${tool} data.`, tool))).toEqual([])
  expect(namesTool('Move your Airtable base', 'Airtable')).toBe(true)
  expect(namesTool('Keep track of stock', 'Make')).toBe(false)
}

test.describe('US-CLI-TEMPLATES-COMMAND: sovrium templates', () => {
  test(
    'CLI-TEMPLATES-001: lists every template the catalogue holds, each by its slug, with its name and description',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the catalogue the binary embeds, read off the tree as the oracle
      // WHEN: a developer lists the templates
      const { stdout, stderr, exitCode } = await captureCliCommand('templates')

      // THEN: the command succeeds, and every template has a line giving its
      // slug, its name and its one-line description
      expect(exitCode, stderr).toBe(0)
      expectEveryTemplateListed(stdout)
    }
  )

  test(
    'CLI-TEMPLATES-002: --json prints one parseable document with the sovrium-templates envelope and exactly eleven typed keys on every row',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a program that needs the template set as data
      // WHEN: it asks for the JSON form
      const { document } = await listAsJson()

      // THEN: stdout is one document whose envelope is versioned, and every
      // row carries the slug, the catalogue's name, description, category and
      // topics, a boolean headless flag, where its files can be read in the
      // public Sovrium repository at this binary's version, and its archetype,
      // import tools and replaced names (null or empty when the catalogue
      // entry declares none)
      expectJsonContract(document)
    }
  )

  test(
    'CLI-TEMPLATES-003: lists the templates in the catalogue order, never sorted',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a catalogue whose key order is the gallery order
      // WHEN: the JSON form is read
      const { document } = await listAsJson()

      // THEN: its rows follow the catalogue key order exactly
      expectCatalogOrder(document)
    }
  )

  test(
    'CLI-TEMPLATES-004: marks every template the catalogue ships as web-facing, and none as headless',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the catalogue, every template of which serves pages a person
      // browses
      // WHEN: the list is read in both forms
      const { document } = await listAsJson()
      const human = await captureCliCommand('templates')
      expect(human.exitCode, human.stderr).toBe(0)

      // THEN: every row carries headless false, and the human list marks no
      // line
      expectNoneHeadless(document, human.stdout)
    }
  )

  test(
    'CLI-TEMPLATES-005: the engine of the JSON document is the version sovrium --version prints',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the binary's own version
      const version = await captureCliCommand('--version')
      expect(version.exitCode).toBe(0)
      expect(version.stdout.trim()).toMatch(/^\d+\.\d+\.\d+/)

      // WHEN: the JSON form is read
      const { document } = await listAsJson()

      // THEN: the document names that same version, so a consumer knows which
      // release the list describes
      expect(document.engine).toBe(version.stdout.trim())
    }
  )

  test(
    'CLI-TEMPLATES-006: --help opens with Usage: and names the --json flag, and sovrium --help lists the verb',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a developer who does not know the verb's flags
      // WHEN: they ask for its help
      const help = await captureCliCommand('templates', ['--help'])

      // THEN: it opens with the usage line, as every verb's help does, and
      // names the JSON form. An unknown verb exits 1 with "Unknown command",
      // so the usage line is what proves the verb exists.
      expect(help.exitCode, help.stderr).toBe(0)
      expect(help.stdout.trimStart().startsWith('Usage:')).toBe(true)
      expect(help.stdout).toContain('sovrium templates')
      expect(help.stdout).toContain('--json')

      // AND: the top-level help lists it among the commands
      const top = await captureCliCommand('--help')
      expect(top.exitCode).toBe(0)
      expect(top.stdout).toMatch(/^\s+sovrium templates\b/m)
    }
  )

  test(
    'CLI-TEMPLATES-007: runs from an empty directory with no config file and no environment',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an empty directory and a scrubbed environment — the state of a
      // machine that has just installed the binary and written no config
      const emptyDir = await mkdtemp(join(tmpdir(), 'sovrium-templates-offline-'))

      try {
        // WHEN: the templates are listed from there
        const { document, stderr } = await listAsJson({ cwd: emptyDir, clearEnv: true })

        // THEN: the whole list comes back, with nothing reached for and missed
        expect(document.templates).toHaveLength(readCatalog().length)
        expect(stderr).not.toMatch(/DATABASE_URL|app\.yaml|config|ENOENT/i)

        // AND: the command wrote nothing into the directory it ran in
        expect(await readdir(emptyDir)).toEqual([])
      } finally {
        await rm(emptyDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-TEMPLATES-010: every JSON row carries the template jobs as the catalogue holds them: its need, or null, and its plain name and one sentence on what it does, in English and French',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the catalogue, each entry of which says what its template does
      // for a person choosing by need, in English and French
      // WHEN: a program (the website gallery, an AI choosing a template) reads
      // the JSON form
      const { document } = await listAsJson()

      // THEN: every row carries the entry's jobs, its need written null when
      // the entry offers it by no need, a need is always one of the closed
      // list, and no word names a tool, a figure or a price; the French says tu
      expectJobs(document)
    }
  )

  // ── @regression test ───────────────────────────────────────────────────────

  test(
    'CLI-TEMPLATES-REGRESSION: a developer can list the templates and read them as JSON, offline',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      const emptyDir = await mkdtemp(join(tmpdir(), 'sovrium-templates-regression-'))

      try {
        await test.step('CLI-TEMPLATES-007: runs from an empty directory with no environment', async () => {
          const { document, stderr } = await listAsJson({ cwd: emptyDir, clearEnv: true })
          expect(document.templates).toHaveLength(readCatalog().length)
          expect(stderr).not.toMatch(/DATABASE_URL|app\.yaml|config|ENOENT/i)
          expect(await readdir(emptyDir)).toEqual([])
        })

        const human = await captureCliCommand('templates', [], { cwd: emptyDir, clearEnv: true })
        const { document } = await listAsJson({ cwd: emptyDir, clearEnv: true })

        await test.step('CLI-TEMPLATES-001: every template is listed with its name and description', async () => {
          expect(human.exitCode, human.stderr).toBe(0)
          expectEveryTemplateListed(human.stdout)
        })

        await test.step('CLI-TEMPLATES-002: the JSON envelope and the eleven typed keys', async () => {
          expectJsonContract(document)
        })

        await test.step('CLI-TEMPLATES-003: the catalogue order', async () => {
          expectCatalogOrder(document)
        })

        await test.step('CLI-TEMPLATES-004: no template is headless', async () => {
          expectNoneHeadless(document, human.stdout)
        })

        await test.step('CLI-TEMPLATES-005: the engine is the binary version', async () => {
          const version = await captureCliCommand('--version')
          expect(document.engine).toBe(version.stdout.trim())
        })

        await test.step('CLI-TEMPLATES-010: every row carries the catalogue jobs', async () => {
          expectJobs(document)
        })

        await test.step('CLI-TEMPLATES-006: the help opens with Usage:', async () => {
          const help = await captureCliCommand('templates', ['--help'])
          expect(help.exitCode).toBe(0)
          expect(help.stdout.trimStart().startsWith('Usage:')).toBe(true)
          expect(help.stdout).toContain('--json')
        })
      } finally {
        await rm(emptyDir, { recursive: true, force: true })
      }
    }
  )
})
