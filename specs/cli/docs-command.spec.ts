/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { SECTIONS } from '@/docs/sections'
import { captureCliClosingStdoutEarly, captureCliCommand } from '@/specs/fixtures/cli'

/**
 * E2E Tests for the `sovrium docs` CLI command
 *
 * Source: docs/user-stories/as-developer/cli/docs-command.md
 *
 * The manual for the binary ships INSIDE the binary, and this command reads it
 * offline. That is the same promise `sovrium types` already makes for the
 * TypeScript surface, extended from types to prose: the declaration it emits
 * describes the schema THAT binary accepts, and the manual printed here
 * describes THAT binary's behaviour. A skew between the running engine and the
 * documentation it hands you is not representable.
 *
 * OFFLINE BY CONSTRUCTION. No config file, no database, no network — which is
 * what `CLI-DOCS-013` asserts by running from an empty directory with a
 * scrubbed environment.
 *
 * TABLES ARE NOT AUTHORED. A fragment carries a directive naming a schema and
 * the command expands it when it prints, so `CLI-DOCS-002` asserts that
 * `llms.full`'s `defaultNote` reaches stdout without any fragment having
 * transcribed it.
 *
 * EVERY REFUSAL CARRIES A POSITIVE CONTROL. Without one, each refusal
 * assertion is satisfied by a binary that has no `docs` command at all, since
 * an unknown subcommand also exits non-zero.
 */

/** A section the manual always registers, used as the TOC anchor. */
const KNOWN_SECTIONS = ['app-schema', 'fields', 'cli-api'] as const

/** The article whose option table is expanded from `LlmsSchema`. */
const LLMS_ARTICLE = 'app-schema/llms-txt'

/**
 * What the registry in `src/docs/sections/` declares, read straight off the
 * manifests rather than off any rendering — the independent oracle `--export`
 * is checked against. A consumer site regenerates its English docs from the
 * export and byte-compares its own committed tree in its own CI; this repo
 * pins the half it owns: the export writes exactly what the registry declares.
 */
const registeredArticles = (): readonly {
  readonly file: string
  readonly section: string
  readonly title: string
  readonly order: number
}[] =>
  SECTIONS.flatMap((section) =>
    section.articles.map((article) => ({
      file: `${article.slug}.md`,
      section: section.slug,
      title: article.title,
      order: article.order,
    }))
  )

/** The sidebar IA the registry declares: sections in reading order, tabs in first appearance. */
const registeredNav = (): {
  readonly sections: readonly {
    readonly slug: string
    readonly tab: string
    readonly count: number
  }[]
  readonly tabs: readonly string[]
} => {
  const ordered = SECTIONS.toSorted((left, right) => left.order - right.order)
  return {
    sections: ordered.map((section) => ({
      slug: section.slug,
      tab: section.tab,
      count: section.articles.length,
    })),
    tabs: [...new Set(ordered.map((section) => section.tab))],
  }
}

/**
 * Assert an exported directory holds exactly one file per registered article,
 * each carrying its registry section, order and title.
 */
const expectExportMatchesRegistry = async (root: string): Promise<readonly string[]> => {
  const registered = registeredArticles()
  const exported = (await readdir(root)).filter((name) => name.endsWith('.md')).toSorted()
  expect(exported).toEqual(registered.map((article) => article.file).toSorted())
  for (const article of registered) {
    const content = await readFile(join(root, article.file), 'utf8')
    expect(content.startsWith('---\n'), `${article.file} opens with frontmatter`).toBe(true)
    expect(content, article.file).toContain(`\nsection: ${article.section}\n`)
    expect(content, article.file).toContain(`\norder: ${article.order}\n`)
    expect(content, article.file).toContain(`\n# ${article.title}\n`)
  }
  return exported
}

/** Articles about the PROJECT, authored on the website and never in the binary. */
const PROJECT_ARTICLES: readonly string[] = [
  'contributing',
  'how-sovrium-is-built',
  'license',
  'trademark',
]

/** The one non-article file `--export` writes into the target. */
const EXPORT_MANIFEST = '_nav.json'

/** An authored website article, standing in for a file the export must never own. */
const AUTHORED_LICENSE = '---\ntitle: License\n---\n\n# License\n\nAuthored on the website.\n'

/**
 * Two former rail groups that held more than twenty articles each: each
 * article's slug and the tab it was filed under.
 */
const PREVIOUS_OVERSIZED_GROUPS: readonly {
  readonly section: string
  readonly tab: string
  readonly slugs: readonly string[]
}[] = [
  {
    section: 'cli-api',
    tab: 'platform',
    slugs: [
      'cli',
      'cli-lifecycle',
      'cli-dev',
      'undo-and-reset',
      'cli-project',
      'cli-init-from-url',
      'cli-init-from-bundle',
      'cli-migrate',
      'cli-client',
      'cli-seed',
      'cli-reindex',
      'cli-admin',
      'backup-restore',
      'usage',
      'bundle',
      'login',
      'deploy',
      'cli-flags',
      'cloud-env',
      'preview',
      'cli-import',
      'cli-import-tables',
      'cli-import-airtable-notion',
      'cli-import-databases',
      'cli-import-automations',
      'cli-import-forms',
      'cli-import-forms-more',
      'cli-import-pages',
      'cli-validate',
      'docs',
      'cli-skills',
      'cli-render',
      'cli-changelog',
      'cli-report',
      'cli-templates',
      'cli-library',
    ],
  },
  {
    section: 'components',
    tab: 'pages',
    slugs: [
      'components-overview',
      'component-modules',
      'reusable-components',
      'template-inputs',
      'layout-components',
      'sidebar-navigation',
      'sidebar-fetched-entries',
      'sidebar-client-navigation',
      'structural-components',
      'content-components',
      'media-components',
      'display-components',
      'stepper-component',
      'bubble-component',
      'navigation-components',
      'overlay-components',
      'feedback-components',
      'interactive-components',
      'action-allow-origins',
      'social-components',
      'ai-chat-component',
      'aspect-ratio-component',
      'label-component',
      'collapsible-component',
      'marker-component',
      'attachment-component',
      'message-component',
      'message-scroller-component',
      'questionnaire-component',
      'drawer-component',
      'calendar-component',
    ],
  },
]

/** The shape of `_nav.json`, as the contract in the user story states it. */
interface ExportManifest {
  readonly format: string
  readonly schemaVersion: number
  readonly engine: string
  readonly lang: string
  readonly tabs: readonly string[]
  readonly sections: readonly {
    readonly slug: string
    readonly title: string
    readonly tab: string
    readonly order: number
    readonly articles: readonly {
      readonly slug: string
      readonly title: string
      readonly sidebarLabel: string
      readonly order: number
      readonly file: string
    }[]
  }[]
  readonly files: readonly string[]
}

test.describe('US-CLI-DOCS-COMMAND: sovrium docs', () => {
  // ── @spec tests ────────────────────────────────────────────────────────────

  test(
    'CLI-DOCS-001: prints a table of contents naming every registered section',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A binary carrying the embedded manual
      // WHEN: The command runs with no arguments
      const result = await captureCliCommand('docs', [])

      // THEN: It succeeds and names the sections a reader can ask for.
      //
      // The table of contents is the entry point an agent reads first, so a
      // section missing from it is a section nobody discovers — the article
      // may still print when addressed directly, which is why this asserts the
      // INDEX rather than the articles.
      expect(result.exitCode).toBe(0)
      for (const section of KNOWN_SECTIONS) {
        expect(result.stdout).toContain(section)
      }
    }
  )

  test(
    'CLI-DOCS-002: prints an article with its option table expanded from the schema',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An article whose fragment carries a `sovrium:options` directive
      // WHEN: The article is addressed by section and slug
      const result = await captureCliCommand('docs', [LLMS_ARTICLE])

      // THEN: The article prints with an H1 and the expanded table.
      expect(result.exitCode).toBe(0)
      const lines = result.stdout.split('\n').filter((line) => line.trim().length > 0)
      expect(lines[0]).toMatch(/^# \S/)

      // THEN: The table names the option AND the default the SCHEMA declares.
      //
      // `full` is documented nowhere in the fragment — its row is expanded from
      // `LlmsSchema`, whose `full` property carries `defaultNote: 'true'`. So a
      // fragment that transcribed the table by hand, or an expansion that
      // silently produced nothing, both fail here. That is the whole point of
      // asserting the DEFAULT rather than merely the option name.
      expect(result.stdout).toContain('full')
      expect(result.stdout).toMatch(/\btrue\b/)
    }
  )

  test(
    'CLI-DOCS-003: returns the slug of an article whose body matches the query',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A corpus containing an article about llms.txt
      // WHEN: A reader searches for the topic rather than the slug
      const result = await captureCliCommand('docs', ['search', 'llms'])

      // THEN: The owning article is named, so the reader can go read it
      expect(result.exitCode).toBe(0)
      expect(result.stdout).toContain('llms-txt')
    }
  )

  test(
    'CLI-DOCS-004: prints one option kind, default and description for a config path',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A config path a reader has seen in an example
      // WHEN: They ask what it accepts
      const result = await captureCliCommand('docs', ['config', 'llms.full'])

      // THEN: All three facts print — the type, the default, and the prose.
      //
      // Each comes from a different annotation on the same node, so asserting
      // all three proves the lookup reads the node rather than a name index.
      expect(result.exitCode).toBe(0)
      expect(result.stdout).toMatch(/boolean/i)
      expect(result.stdout).toMatch(/\btrue\b/)
      expect(result.stdout).toMatch(/llms-full\.txt/)
    }
  )

  test(
    'CLI-DOCS-005: prints an environment variable documentation entry',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An operator holding an env var name from a deployment guide
      // WHEN: They ask what it does
      const result = await captureCliCommand('docs', ['env', 'DATABASE_URL'])

      // THEN: The variable is described, including what its absence means.
      //
      // Env documentation is hand-written rather than generated — the ECO_*
      // precedent proves a directory walk drops real variables silently — so
      // this asserts the prose reached the payload.
      expect(result.exitCode).toBe(0)
      expect(result.stdout).toContain('DATABASE_URL')
      expect(result.stdout).toMatch(/sqlite/i)
    }
  )

  test(
    'CLI-DOCS-006: prints a command documentation entry beside its help text',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A dispatchable verb
      // WHEN: The reader asks about it
      const result = await captureCliCommand('docs', ['cli', 'migrate'])

      // THEN: Both halves print — the curated help and the authored prose
      expect(result.exitCode).toBe(0)
      expect(result.stdout).toContain('sovrium migrate')
      expect(result.stdout).toMatch(/--dry-run|--check/)
    }
  )

  test(
    'CLI-DOCS-007: prints the section slugs and exits for --list-sections',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A caller that wants the vocabulary, not the content
      // WHEN: The listing flag is passed
      const result = await captureCliCommand('docs', ['--list-sections'])

      // THEN: The slugs print, and the manual body does not
      expect(result.exitCode).toBe(0)
      for (const section of KNOWN_SECTIONS) {
        expect(result.stdout).toContain(section)
      }
      expect(result.stdout.length).toBeLessThan(4000)
    }
  )

  test(
    'CLI-DOCS-008: produces identical bytes for --full across two runs of one binary',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The whole manual, which the website pins a version of and
      // regenerates — so any diff must be a real change rather than noise
      // WHEN: It is produced twice from the same binary
      const first = await captureCliCommand('docs', ['--full'])
      const second = await captureCliCommand('docs', ['--full'])

      // THEN: The bytes are identical.
      //
      // Asserted on the RAW string rather than on a normalised form: a map
      // iteration order or an unsorted glob would reorder sections between
      // runs, and normalising here would hide exactly that.
      expect(first.exitCode).toBe(0)
      expect(second.exitCode).toBe(0)
      expect(first.stdout.length).toBeGreaterThan(1000)
      expect(second.stdout).toBe(first.stdout)
    }
  )

  test(
    'CLI-DOCS-009: prints a parseable JSON document carrying sections and articles',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A tooling consumer — the website renders its docs zone from this
      // WHEN: JSON is requested
      const result = await captureCliCommand('docs', ['--format', 'json'])

      // THEN: stdout parses, and carries the structure a renderer needs
      expect(result.exitCode).toBe(0)
      const parsed: unknown = JSON.parse(result.stdout)
      expect(Array.isArray((parsed as { sections?: unknown }).sections)).toBe(true)
    }
  )

  test(
    'CLI-DOCS-010: refuses an unknown --format rather than silently defaulting',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A binary carrying the manual — and THE POSITIVE CONTROL FIRST:
      // the command EXISTS and exits 0 on a format it supports. Without it the
      // assertions below are satisfied by a binary with no `docs` command at
      // all, since an unknown subcommand also exits non-zero, so the exit code
      // alone proves nothing.
      const supported = await captureCliCommand('docs', ['--format', 'json'])
      expect(supported.exitCode).toBe(0)

      // WHEN: An unsupported format is requested
      const result = await captureCliCommand('docs', ['--format', 'yaml'])

      // THEN: It refuses, naming the accepted values.
      //
      // A silent fallback to markdown is the worse failure: a build step asking
      // for `yaml` receives markdown, exits 0, writes the wrong file, and
      // nobody looks again.
      expect(result.exitCode).not.toBe(0)
      expect(result.stderr).toContain('--format')
      expect(result.stderr).toMatch(/md|markdown/)
      expect(result.stderr).toContain('json')
      expect(result.stderr).toContain('llms')
    }
  )

  test(
    'CLI-DOCS-011: refuses a --lang other than en rather than serving English anyway',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A binary whose manual is English, with THE POSITIVE CONTROL that
      // the supported locale is accepted
      const supported = await captureCliCommand('docs', ['--lang', 'en', '--list-sections'])
      expect(supported.exitCode).toBe(0)

      // WHEN: A locale the binary does not carry is requested
      const result = await captureCliCommand('docs', ['--lang', 'fr', '--list-sections'])

      // THEN: It refuses BY NAME.
      //
      // The in-binary manual is English. The flag exists so that adding a
      // locale later is not a breaking change — and serving English to someone
      // who asked for French is the failure the flag exists to prevent, since
      // they will not check.
      expect(result.exitCode).not.toBe(0)
      expect(result.stderr).toContain('fr')
      expect(result.stderr).toContain('en')
    }
  )

  test(
    'CLI-DOCS-012: refuses an unknown section or article by name',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A registered section, as THE POSITIVE CONTROL that the command
      // resolves a section it does carry
      const known = await captureCliCommand('docs', ['app-schema'])
      expect(known.exitCode).toBe(0)

      // WHEN: A section nobody registered is addressed
      const result = await captureCliCommand('docs', ['not-a-section'])

      // THEN: It refuses, naming what was not found.
      //
      // Printing the table of contents instead would let a reader conclude
      // their section was empty rather than misspelled.
      expect(result.exitCode).not.toBe(0)
      expect(result.stderr).toContain('not-a-section')
    }
  )

  test(
    'CLI-DOCS-013: runs with no config file in the working directory and no database',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An empty directory — no app.yaml, no app.ts — and an
      // environment with no DATABASE_URL, which is the state of a machine that
      // has just installed the binary and not yet written a config
      const emptyDir = await mkdtemp(join(tmpdir(), 'sovrium-docs-offline-'))

      try {
        // WHEN: The manual is read from there
        const result = await captureCliCommand('docs', ['--list-sections'], {
          cwd: emptyDir,
          clearEnv: true,
        })

        // THEN: It succeeds. The manual is a property of the binary, not of a
        // project, so requiring a config to read it would make it unavailable
        // exactly when a reader most needs it — before they have written one.
        expect(result.exitCode).toBe(0)
        expect(result.stdout).toContain('app-schema')
        expect(result.stderr).not.toMatch(/DATABASE_URL|config|ENOENT/i)
      } finally {
        await rm(emptyDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DOCS-014: lists the passing acceptance criteria of the stories an article cites',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An article citing user stories whose specs are authored
      // WHEN: The article prints
      const result = await captureCliCommand('docs', [LLMS_ARTICLE])

      // THEN: A Behaviour block carries their criteria.
      //
      // A line here is the criterion of a test that is authored and unpinned,
      // not a sentence someone wrote beside a feature. Criteria whose spec is
      // still pinned are omitted, so the manual never describes behaviour that
      // has not been specified.
      expect(result.exitCode).toBe(0)
      expect(result.stdout).toContain('Behaviour')
      expect(result.stdout).toMatch(/llms\.txt/)
    }
  )

  test(
    'CLI-DOCS-015: prints the console route matching a page name, its summary and its article',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A console page a reader has reached in the admin UI, named the
      // way the sidebar names it
      // WHEN: They ask what it shows
      const result = await captureCliCommand('docs', ['admin', 'records'])

      // THEN: The route the console actually serves for that surface is named,
      // with the article that documents it.
      //
      // The ROUTE, mount and all, rather than the word: the query is the word
      // `records`, so `toMatch(/records/i)` alone would be satisfied by a
      // command that printed the argument back and found nothing. The sidebar
      // label and the route now agree (`Records` at `/_admin/records`); the
      // lookup is what gives a reader holding the label the full address.
      expect(result.exitCode).toBe(0)
      expect(result.stdout).toContain('/_admin/records')
      expect(result.stdout).toContain('admin/admin-console-pages')

      // …and it FILTERED rather than printing the inventory. A command that
      // dumped every console route would satisfy every assertion above.
      expect(result.stdout).not.toContain('/_admin/design-system/voice')
    }
  )

  // ── @spec tests — `--export <dir>` ─────────────────────────────────────────
  //
  // The website lives in its own repository and consumes only the released
  // binary: it regenerates its English docs tree from `--export` and
  // byte-compares that tree in its own CI. This repository pins the half it
  // owns — `CLI-DOCS-017` holds the export to exactly what the article registry
  // declares, and `CLI-DOCS-019` holds two exports of one binary byte-identical.

  test(
    'CLI-DOCS-016: writes one markdown file per registered article and a nav manifest with --export',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: A target directory that does not exist yet, two levels deep —
      // the shape of a consumer repository's `content/docs/en/`
      const root = await mkdtemp(join(tmpdir(), 'sovrium-docs-export-'))
      const target = join(root, 'content', 'docs', 'en')

      try {
        // WHEN: The manual is exported into it
        const result = await captureCliCommand('docs', ['--export', target], {
          timeout: 90_000,
        })

        // THEN: It succeeds, creating the directory and its parents
        expect(result.exitCode, `stderr:\n${result.stderr}`).toBe(0)
        const files = await readdir(target)

        // THEN: One article per registered slug, plus exactly one manifest.
        //
        // The floor is far below the real count (~234) and exists to catch an
        // export that wrote the manifest and no articles, or one article per
        // SECTION rather than per article.
        const articles = files.filter((name) => name.endsWith('.md'))
        expect(articles.length).toBeGreaterThan(200)
        expect(files.filter((name) => !name.endsWith('.md'))).toEqual([EXPORT_MANIFEST])

        // THEN: An article is the website shape — frontmatter, then the body the
        // `docs <address>` verb prints — not the bare CLI render.
        const llms = await readFile(join(target, 'llms-txt.md'), 'utf8')
        expect(llms.startsWith('---\ntitle: Publish llms.txt\n')).toBe(true)
        expect(llms).toContain('\nsection: app-schema\n')
        expect(llms).toContain('# Publish llms.txt')

        // THEN: One destination per run — the articles went to disk, the
        // manual did not ALSO go to stdout.
        expect(result.stdout).not.toContain('# Publish llms.txt')
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DOCS-017: exports exactly one file per registered article, carrying its section, order and title',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: The article registry the binary carries (`src/docs/sections/`)
      expect(registeredArticles().length).toBeGreaterThan(200)
      const root = await mkdtemp(join(tmpdir(), 'sovrium-docs-export-parity-'))

      try {
        // WHEN: The binary exports the manual
        const result = await captureCliCommand('docs', ['--export', root], { timeout: 90_000 })
        expect(result.exitCode, `stderr:\n${result.stderr}`).toBe(0)

        // THEN: It writes exactly the registered articles — no more, no fewer.
        // A missing slug is a page a consumer site would lose; an extra one is
        // a page it would gain that nobody reviewed. Each file carries the
        // section, order and title its registry entry declares.
        const exported = await expectExportMatchesRegistry(root)

        // THEN: The four PROJECT articles (licence, trademark, contributing, how
        // it is built) are not in the binary and are not exported: they stay
        // authored on the website.
        for (const slug of PROJECT_ARTICLES) expect(exported).not.toContain(`${slug}.md`)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DOCS-018: describes the sections, tabs and article order in the exported _nav.json manifest',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: The sidebar IA the registry declares — the data the manifest
      // must carry for a consumer site's sidebar
      const { sections: expectedSections, tabs: expectedTabs } = registeredNav()
      expect(expectedSections.length).toBeGreaterThan(30)
      const version = await captureCliCommand('--version', [])
      const root = await mkdtemp(join(tmpdir(), 'sovrium-docs-export-nav-'))

      try {
        // WHEN: The manual is exported
        const result = await captureCliCommand('docs', ['--export', root], { timeout: 90_000 })
        expect(result.exitCode, `stderr:\n${result.stderr}`).toBe(0)
        const manifest = JSON.parse(
          await readFile(join(root, EXPORT_MANIFEST), 'utf8')
        ) as ExportManifest

        // THEN: It identifies itself, and the binary that wrote it — so a
        // consumer pinning a version can tell which engine its docs describe.
        expect(manifest.format).toBe('sovrium-docs-export')
        expect(manifest.schemaVersion).toBe(1)
        expect(manifest.lang).toBe('en')
        expect(manifest.engine).toBe(version.stdout.trim())

        // THEN: The sections, in manual reading order, each under the tab its
        // registry manifest files it under, with the same article count.
        expect(
          manifest.sections.map((section) => ({
            slug: section.slug,
            tab: section.tab,
            count: section.articles.length,
          }))
        ).toEqual(expectedSections)
        expect(manifest.tabs).toEqual(expectedTabs)

        // THEN: Each section carries what a sidebar needs without re-reading
        // the articles: a title, an order, and its articles sorted by order.
        for (const section of manifest.sections) {
          expect(section.title.length).toBeGreaterThan(0)
          const orders = section.articles.map((article) => article.order)
          expect(orders).toEqual(orders.toSorted((left, right) => left - right))
        }

        // THEN: Every article entry agrees with the file it names — the
        // manifest is an index of the export, not a second source that drifts.
        const llms = manifest.sections
          .flatMap((section) => section.articles.map((article) => ({ section, article })))
          .find(({ article }) => article.slug === 'llms-txt')
        expect(llms?.section.slug).toBe('app-schema')
        expect(llms?.article).toEqual({
          slug: 'llms-txt',
          title: 'Publish llms.txt',
          sidebarLabel: 'Publish llms.txt',
          order: 9060,
          file: 'llms-txt.md',
        })

        // THEN: `files` lists exactly what the export wrote, sorted — the
        // ownership record `--force` reads on the next run.
        const written = (await readdir(root)).filter((name) => name !== EXPORT_MANIFEST)
        expect(manifest.files).toEqual(written.toSorted())
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DOCS-019: produces identical bytes for --export across two runs of one binary',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: Two empty targets
      const first = await mkdtemp(join(tmpdir(), 'sovrium-docs-export-a-'))
      const second = await mkdtemp(join(tmpdir(), 'sovrium-docs-export-b-'))

      try {
        // WHEN: The same binary exports into each
        const [runA, runB] = await Promise.all([
          captureCliCommand('docs', ['--export', first], { timeout: 120_000 }),
          captureCliCommand('docs', ['--export', second], { timeout: 120_000 }),
        ])
        expect(runA.exitCode, `stderr:\n${runA.stderr}`).toBe(0)
        expect(runB.exitCode, `stderr:\n${runB.stderr}`).toBe(0)

        // THEN: The same file set, and every file — the manifest included — is
        // byte-identical. A map iteration order, a timestamp or an absolute
        // path in the manifest would each surface here as a diff a consumer
        // cannot tell from a real change.
        const namesA = (await readdir(first)).toSorted()
        expect((await readdir(second)).toSorted()).toEqual(namesA)
        expect(namesA).toContain(EXPORT_MANIFEST)
        for (const name of namesA) {
          const [a, b] = await Promise.all([
            readFile(join(first, name), 'utf8'),
            readFile(join(second, name), 'utf8'),
          ])
          expect(b, `${name} differs between two runs`).toBe(a)
        }
      } finally {
        await rm(first, { recursive: true, force: true })
        await rm(second, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DOCS-020: refuses to export into a non-empty directory without --force',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: THE POSITIVE CONTROL FIRST — an existing but EMPTY directory is
      // accepted. Without it the refusal below is satisfied by a binary that
      // does not know `--export` at all, since an unknown flag also exits
      // non-zero.
      const empty = await mkdtemp(join(tmpdir(), 'sovrium-docs-export-empty-'))
      const occupied = await mkdtemp(join(tmpdir(), 'sovrium-docs-export-occupied-'))

      try {
        const control = await captureCliCommand('docs', ['--export', empty], { timeout: 90_000 })
        expect(control.exitCode, `stderr:\n${control.stderr}`).toBe(0)

        // GIVEN: A directory already holding an authored article
        await writeFile(join(occupied, 'license.md'), AUTHORED_LICENSE)

        // WHEN: The manual is exported into it without --force
        const result = await captureCliCommand('docs', ['--export', occupied])

        // THEN: It refuses, naming the directory and the flag that would allow it
        expect(result.exitCode).not.toBe(0)
        expect(result.stderr).toContain(occupied)
        expect(result.stderr).toContain('--force')

        // THEN: Nothing was written and nothing was touched. A refusal that had
        // already written half the manual would leave the consumer's tree in a
        // state neither run produced.
        expect(await readdir(occupied)).toEqual(['license.md'])
        expect(await readFile(join(occupied, 'license.md'), 'utf8')).toBe(AUTHORED_LICENSE)
      } finally {
        await rm(empty, { recursive: true, force: true })
        await rm(occupied, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DOCS-021: replaces only the files a previous export owns when --force is passed',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: A consumer tree produced by a previous export…
      const target = await mkdtemp(join(tmpdir(), 'sovrium-docs-export-force-'))

      try {
        const initial = await captureCliCommand('docs', ['--export', target], { timeout: 90_000 })
        expect(initial.exitCode, `stderr:\n${initial.stderr}`).toBe(0)
        const pristine = await readFile(join(target, 'llms-txt.md'), 'utf8')

        // …in which an exported article was hand-edited,
        await writeFile(join(target, 'llms-txt.md'), 'Hand-edited — this must not survive.\n')
        // …an authored article the manual does not produce sits beside the rest,
        await writeFile(join(target, 'license.md'), AUTHORED_LICENSE)
        // …and an article a previous engine exported has since been retired,
        // recorded as such in that export's own manifest.
        const manifestPath = join(target, EXPORT_MANIFEST)
        const previous = JSON.parse(await readFile(manifestPath, 'utf8')) as ExportManifest
        await writeFile(join(target, 'retired-article.md'), '# Retired\n')
        await writeFile(
          manifestPath,
          JSON.stringify({ ...previous, files: [...previous.files, 'retired-article.md'] })
        )

        // WHEN: The manual is re-exported with --force
        const result = await captureCliCommand('docs', ['--export', target, '--force'], {
          timeout: 90_000,
        })
        expect(result.exitCode, `stderr:\n${result.stderr}`).toBe(0)

        // THEN: The hand edit is overwritten with the manual's bytes
        expect(await readFile(join(target, 'llms-txt.md'), 'utf8')).toBe(pristine)

        // THEN: The retired article — owned by the previous export, produced by
        // no current one — is removed. Leaving it is how a renamed article stays
        // served and in the sidebar forever.
        expect(await readdir(target)).not.toContain('retired-article.md')

        // THEN: The authored article, which no export ever listed, is untouched.
        // `--force` replaces what the export OWNS; it never clears the directory.
        expect(await readFile(join(target, 'license.md'), 'utf8')).toBe(AUTHORED_LICENSE)

        // THEN: The new manifest records the current set only.
        const current = JSON.parse(await readFile(manifestPath, 'utf8')) as ExportManifest
        expect(current.files).not.toContain('retired-article.md')
        expect(current.files).not.toContain('license.md')
        expect(current.files).toEqual(previous.files)
      } finally {
        await rm(target, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-DOCS-022: refuses --export without a directory or combined with another output mode',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      const root = await mkdtemp(join(tmpdir(), 'sovrium-docs-export-refuse-'))

      try {
        // GIVEN: THE POSITIVE CONTROL — a well-formed export succeeds, so the
        // refusals below are refusals of the COMBINATION, not of the flag
        const control = await captureCliCommand('docs', ['--export', join(root, 'ok')], {
          timeout: 90_000,
        })
        expect(control.exitCode, `stderr:\n${control.stderr}`).toBe(0)

        // WHEN: `--export` is given no directory
        const bare = await captureCliCommand('docs', ['--export'])

        // THEN: It refuses by name rather than exporting into the working
        // directory — which, run from a project root, is where `app.ts` lives.
        expect(bare.exitCode).not.toBe(0)
        expect(bare.stderr).toContain('--export')

        // WHEN: `--export` is combined with `--full`, which prints the manual
        // to ONE destination of its own
        const conflicting = join(root, 'conflict')
        const both = await captureCliCommand('docs', ['--export', conflicting, '--full'])

        // THEN: It refuses, naming both flags, and creates nothing. Choosing one
        // silently would leave the caller not knowing which output they got.
        expect(both.exitCode).not.toBe(0)
        expect(both.stderr).toContain('--export')
        expect(both.stderr).toContain('--full')
        expect(await readdir(root)).toEqual(['ok'])
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  // ── the library section ─────────────────────────────────────────────────────
  // The catalogue `sovrium library` installs from is documented in this same
  // manual, one article per entry. `library` is a SECTION slug: there is no
  // `docs library` sub-command, because a sub-command sharing a section's slug
  // hides that section's index.

  test(
    'CLI-DOCS-023: prints the library section index listing entries by kind',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A binary whose catalogue ships blocks, connections and recipes
      // WHEN: A reader asks for the `library` section
      const result = await captureCliCommand('docs', ['library'])

      // THEN: It prints the section index — not a refusal, and not a
      // different verb — naming an entry of each kind
      expect(result.exitCode).toBe(0)
      expect(result.stdout).toContain('connection-qonto')
      expect(result.stdout).toContain('block-hero-centered')
      expect(result.stdout).toContain('recipe-form-to-brevo')

      // THEN: The entries are grouped by kind, blocks before connections
      // before recipes, so a reader scanning for "a connection" finds them
      // together
      const blocks = result.stdout.search(/^#+ .*Blocks/im)
      const connections = result.stdout.search(/^#+ .*Connections/im)
      const recipes = result.stdout.search(/^#+ .*Recipes/im)
      expect(blocks).toBeGreaterThanOrEqual(0)
      expect(connections).toBeGreaterThan(blocks)
      expect(recipes).toBeGreaterThan(connections)
    }
  )

  test(
    'CLI-DOCS-024: prints a library entry article with its install command, secret names and provider link',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The Qonto connection entry
      // WHEN: Its article is read by section and slug
      const result = await captureCliCommand('docs', ['library/connection-qonto'])

      // THEN: The article says how to install it, which secrets it needs —
      // names, never values — and where the provider documents its API
      expect(result.exitCode).toBe(0)
      expect(result.stdout.split('\n')[0]).toMatch(/^# \S/)
      expect(result.stdout).toContain('sovrium library add connection/qonto')
      expect(result.stdout).toContain('QONTO_LOGIN')
      expect(result.stdout).toContain('QONTO_SECRET_KEY')
      expect(result.stdout).toMatch(/https:\/\/\S*qonto\S*/)

      // THEN: It links to the platform feature it is built on, so a reader
      // can go from the preset to the general mechanism
      expect(result.stdout).toContain('connections')
    }
  )

  test(
    'CLI-DOCS-025: returns the provider library entry article when searching a provider name',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A manual in which only the library mentions Qonto
      // WHEN: A reader searches for the provider by name
      const result = await captureCliCommand('docs', ['search', 'qonto'])

      // THEN: The library entry is found: a reader who knows only the provider's
      // name is exactly the reader the entry exists for
      expect(result.exitCode).toBe(0)
      expect(result.stdout).toContain('library/connection-qonto')
    }
  )

  test(
    'CLI-DOCS-026: resolves a config key whose name contains a colon, and still refuses an unknown one',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A key AppSchema declares with a colon in its own name — the Open
      //        Graph shorthand `og:site_name` under `pages[].meta` — which the
      //        generated SEO reference prints as a bare path
      // WHEN: A reader looks it up exactly as the config writes it
      const result = await captureCliCommand('docs', ['config', 'pages[].meta.og:site_name'])

      // THEN: The option prints, with the prose on its own node, which names
      //       the long form it abbreviates
      expect(result.exitCode, result.stderr).toBe(0)
      expect(result.stdout).toContain('pages[].meta.og:site_name')
      expect(result.stdout).toMatch(/site name/i)
      expect(result.stdout).toContain('openGraph.siteName')

      // AND: The long form still resolves — the colon fix must not disturb the
      //      dotted grammar every other lookup uses
      const longForm = await captureCliCommand('docs', [
        'config',
        'pages[].meta.openGraph.siteName',
      ])
      expect(longForm.exitCode).toBe(0)

      // AND: A colon key the schema does not declare is still refused, so the
      //      lookup did not simply stop checking anything that contains a colon
      const unknown = await captureCliCommand('docs', [
        'config',
        'pages[].meta.og:favourite_colour',
      ])
      expect(unknown.exitCode).not.toBe(0)
      expect(unknown.stderr).toContain('No config option')
    }
  )

  test(
    'CLI-DOCS-027: matches an identifier spelled with underscores as written in the article body',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An environment variable documented only in the BODY of the
      //        hosting environment-variable article — in a table row, not in
      //        its title, description or keywords, which are matched unflattened
      // WHEN: A reader searches for the variable exactly as they would type it
      const result = await captureCliCommand('docs', ['search', 'SOVRIUM_PREVIEW_TOKEN'])

      // THEN: The article that documents it is found: an `_` inside an identifier is
      //       not read as emphasis
      expect(result.exitCode, result.stderr).toBe(0)
      expect(result.stdout).toContain('configuration/env-vars-hosting')

      // AND: The excerpt shows the identifier whole, not `SOVRIUMPREVIEWTOKEN`
      expect(result.stdout).toContain('SOVRIUM_PREVIEW_TOKEN')
      expect(result.stdout).not.toContain('SOVRIUMPREVIEWTOKEN')

      // AND: A lower-case identifier behaves the same — `page_view` is
      //      documented in the body of the analytics events article
      const lowerCase = await captureCliCommand('docs', ['search', 'page_view'])
      expect(lowerCase.exitCode, lowerCase.stderr).toBe(0)
      expect(lowerCase.stdout).toContain('analytics-events')
    }
  )

  test(
    'CLI-DOCS-028: exports no rail group above twenty articles, each article keeping its tab and its previous address',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: The two oversized groups of release 0.46.1: thirty-six command
      //        articles under `cli-api` on the `platform` tab, thirty-one under
      //        `components` on the `pages` tab
      const previous = PREVIOUS_OVERSIZED_GROUPS
      const root = await mkdtemp(join(tmpdir(), 'sovrium-docs-export-groups-'))

      try {
        // WHEN: The manual is exported for a docs site
        const result = await captureCliCommand('docs', ['--export', root], { timeout: 90_000 })
        expect(result.exitCode, `stderr:\n${result.stderr}`).toBe(0)
        const manifest = JSON.parse(
          await readFile(join(root, EXPORT_MANIFEST), 'utf8')
        ) as ExportManifest

        // THEN: No rail group a reader opens holds more than twenty articles
        //       (the library catalogue is an index of entries, not a group of
        //       articles, and keeps its own shape)
        const oversized = manifest.sections
          .filter((section) => section.slug !== 'library' && section.articles.length > 20)
          .map((section) => `${section.slug} (${section.articles.length})`)
        expect(oversized).toEqual([])

        // THEN: Every article of the two former groups is still exported under
        //       its own slug, in a group filed under the tab it had, so a site
        //       that maps tabs to zones needs only the new group labels
        const tabOf = new Map(
          manifest.sections.flatMap((section) =>
            section.articles.map((article) => [article.slug, section.tab] as const)
          )
        )
        for (const group of previous) {
          for (const slug of group.slugs) {
            expect(tabOf.get(slug), `${group.section}/${slug}`).toBe(group.tab)
          }
        }

        // THEN: The old groups are now several, each listed by --list-sections
        const listed = await captureCliCommand('docs', ['--list-sections'])
        expect(listed.exitCode, listed.stderr).toBe(0)
        const newGroups = manifest.sections.filter(
          (section) =>
            section.slug !== 'cli-api' &&
            section.slug !== 'components' &&
            section.articles.some((article) =>
              previous.some((group) => group.slugs.includes(article.slug))
            )
        )
        expect(newGroups.length).toBeGreaterThanOrEqual(2)
        for (const group of newGroups) {
          expect(listed.stdout).toContain(group.slug)
        }
      } finally {
        await rm(root, { recursive: true, force: true })
      }

      // THEN: An address a reader or an Agent Skill wrote against the previous
      //       release still answers with the same article, wherever it now sits
      for (const [address, title] of [
        ['cli-api/bundle', '# Bundle an App'],
        ['cli-api/cli-import', '# Migrating From Another Tool'],
        ['cli-api/cli-library', '# The Library of Ready-Made Pieces'],
        ['components/drawer-component', '# The Drawer Component'],
        ['components/content-components', '# Content Components'],
      ] as const) {
        const article = await captureCliCommand('docs', [address])
        expect(article.exitCode, `${address}: ${article.stderr}`).toBe(0)
        expect(article.stdout, address).toContain(title)
      }
    }
  )

  // ── @regression test ───────────────────────────────────────────────────────

  test(
    'CLI-DOCS-REGRESSION: an agent can find, read and look up configuration entirely offline',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      test.setTimeout(300_000)
      const emptyDir = await mkdtemp(join(tmpdir(), 'sovrium-docs-regression-'))
      const outputPath = join(emptyDir, 'manual.md')

      try {
        await test.step('CLI-DOCS-013: the manual reads from an empty directory with no environment', async () => {
          // Every step below runs from `emptyDir` with `clearEnv`, so this one
          // states the precondition explicitly rather than leaving it implied
          // by the fixture options: a clean stderr proves nothing was reached
          // for and missed. A warning about an absent config would still exit
          // 0 and would still make the offline claim false.
          const result = await captureCliCommand('docs', ['--list-sections'], {
            cwd: emptyDir,
            clearEnv: true,
          })
          expect(result.exitCode).toBe(0)
          expect(result.stderr).not.toMatch(/DATABASE_URL|config|ENOENT/i)
        })

        await test.step('CLI-DOCS-001: the table of contents names the sections', async () => {
          const result = await captureCliCommand('docs', [], { cwd: emptyDir, clearEnv: true })
          expect(result.exitCode).toBe(0)
          for (const section of KNOWN_SECTIONS) expect(result.stdout).toContain(section)
        })

        await test.step('CLI-DOCS-007: --list-sections gives the vocabulary without the body', async () => {
          const result = await captureCliCommand('docs', ['--list-sections'], {
            cwd: emptyDir,
            clearEnv: true,
          })
          expect(result.exitCode).toBe(0)
          for (const section of KNOWN_SECTIONS) expect(result.stdout).toContain(section)
          // The length bound is the assertion that carries weight: printing the
          // whole manual would also contain every slug and pass the loop above.
          expect(result.stdout.length).toBeLessThan(4000)
        })

        await test.step('CLI-DOCS-003: search finds the article for a topic', async () => {
          const result = await captureCliCommand('docs', ['search', 'llms'], {
            cwd: emptyDir,
            clearEnv: true,
          })
          expect(result.exitCode).toBe(0)
          expect(result.stdout).toContain('llms-txt')
        })

        await test.step('CLI-DOCS-012: a misspelled section is refused by name', async () => {
          // POSITIVE CONTROL FIRST: a section the binary does carry resolves.
          // Without it the refusal below is satisfied by a binary that has no
          // `docs` command at all, since an unknown subcommand also exits
          // non-zero.
          const known = await captureCliCommand('docs', ['app-schema'], {
            cwd: emptyDir,
            clearEnv: true,
          })
          expect(known.exitCode).toBe(0)

          const result = await captureCliCommand('docs', ['not-a-section'], {
            cwd: emptyDir,
            clearEnv: true,
          })
          expect(result.exitCode).not.toBe(0)
          expect(result.stderr).toContain('not-a-section')
        })

        await test.step('CLI-DOCS-002: the article prints with its expanded table', async () => {
          const result = await captureCliCommand('docs', [LLMS_ARTICLE], {
            cwd: emptyDir,
            clearEnv: true,
          })
          expect(result.exitCode).toBe(0)
          expect(result.stdout).toContain('full')
          expect(result.stdout).toMatch(/\btrue\b/)
        })

        await test.step('CLI-DOCS-014: the same article carries the criteria of its stories', async () => {
          const result = await captureCliCommand('docs', [LLMS_ARTICLE], {
            cwd: emptyDir,
            clearEnv: true,
          })
          expect(result.exitCode).toBe(0)
          expect(result.stdout).toContain('Behaviour')
          expect(result.stdout).toMatch(/llms\.txt/)
        })

        await test.step('CLI-DOCS-004: one option resolves to kind, default and prose', async () => {
          const result = await captureCliCommand('docs', ['config', 'llms.full'], {
            cwd: emptyDir,
            clearEnv: true,
          })
          expect(result.exitCode).toBe(0)
          expect(result.stdout).toMatch(/boolean/i)
        })

        await test.step('CLI-DOCS-005: an environment variable resolves to what its absence means', async () => {
          const result = await captureCliCommand('docs', ['env', 'DATABASE_URL'], {
            cwd: emptyDir,
            clearEnv: true,
          })
          expect(result.exitCode).toBe(0)
          expect(result.stdout).toContain('DATABASE_URL')
          // The default engine is the fact an operator came for: echoing the
          // variable name back would otherwise satisfy the assertion above.
          expect(result.stdout).toMatch(/sqlite/i)
        })

        await test.step('CLI-DOCS-006: a command resolves to its help text beside its prose', async () => {
          const result = await captureCliCommand('docs', ['cli', 'migrate'], {
            cwd: emptyDir,
            clearEnv: true,
          })
          expect(result.exitCode).toBe(0)
          expect(result.stdout).toContain('sovrium migrate')
          expect(result.stdout).toMatch(/--dry-run|--check/)
        })

        await test.step('CLI-DOCS-015: a console page name resolves to the route it serves', async () => {
          const result = await captureCliCommand('docs', ['admin', 'records'], {
            cwd: emptyDir,
            clearEnv: true,
          })
          expect(result.exitCode).toBe(0)
          // The full mounted route, not the echoed word. The negative keeps the
          // step from passing on an unfiltered dump.
          expect(result.stdout).toContain('/_admin/records')
          expect(result.stdout).toContain('admin/admin-console-pages')
          expect(result.stdout).not.toContain('/_admin/design-system/voice')
        })

        await test.step('CLI-DOCS-009: the same manual is available as parseable JSON', async () => {
          const result = await captureCliCommand('docs', ['--format', 'json'], {
            cwd: emptyDir,
            clearEnv: true,
          })
          expect(result.exitCode).toBe(0)
          const parsed: unknown = JSON.parse(result.stdout)
          expect(Array.isArray((parsed as { sections?: unknown }).sections)).toBe(true)
        })

        await test.step('CLI-DOCS-010: an unknown format is refused by name', async () => {
          const result = await captureCliCommand('docs', ['--format', 'yaml'], {
            cwd: emptyDir,
            clearEnv: true,
          })
          expect(result.exitCode).not.toBe(0)
          expect(result.stderr).toContain('json')
        })

        await test.step('CLI-DOCS-011: an unavailable locale is refused rather than served in English', async () => {
          // POSITIVE CONTROL FIRST: the locale the binary does carry is taken.
          const supported = await captureCliCommand('docs', ['--lang', 'en', '--list-sections'], {
            cwd: emptyDir,
            clearEnv: true,
          })
          expect(supported.exitCode).toBe(0)

          const result = await captureCliCommand('docs', ['--lang', 'fr', '--list-sections'], {
            cwd: emptyDir,
            clearEnv: true,
          })
          expect(result.exitCode).not.toBe(0)
          expect(result.stderr).toContain('fr')
          expect(result.stderr).toContain('en')
        })

        await test.step('CLI-DOCS-008: --full is byte-identical across two runs', async () => {
          const first = await captureCliCommand('docs', ['--full'], {
            cwd: emptyDir,
            clearEnv: true,
          })
          const second = await captureCliCommand('docs', ['--full'], {
            cwd: emptyDir,
            clearEnv: true,
          })
          expect(second.stdout).toBe(first.stdout)
        })

        await test.step('the manual can be written beside a project for an agent', async () => {
          const result = await captureCliCommand('docs', ['--full', '--output', outputPath], {
            cwd: emptyDir,
            clearEnv: true,
          })
          expect(result.exitCode).toBe(0)
          const written = await readFile(outputPath, 'utf8')
          expect(written.length).toBeGreaterThan(1000)
          // ONE destination per run: `--output` does not also print, so a shell
          // redirect cannot silently duplicate the manual into two places.
          expect(result.stdout).not.toContain(written.slice(0, 200))
        })

        await test.step('a reader that closes the pipe early ends the verb quietly, exit 0', async () => {
          const piped = await captureCliClosingStdoutEarly('docs', ['--full'], { cwd: emptyDir })
          expect(piped.received).toBeGreaterThan(0)
          expect(piped.stderr).toBe('')
          expect(piped.exitCode).toBe(0)
        })
      } finally {
        await rm(emptyDir, { recursive: true, force: true })
      }

      {
        const { root, target, twin } =
          await test.step('CLI-DOCS-REGRESSION-2: a consumer repository can regenerate its docs tree from the binary alone', async () => {
            const root = await mkdtemp(join(tmpdir(), 'sovrium-docs-export-regression-'))
            const target = join(root, 'content', 'docs', 'en')
            const twin = join(root, 'twin')

            return { root, target, twin }
          })

        try {
          await test.step('CLI-DOCS-016: --export writes one file per article and a manifest', async () => {
            const result = await captureCliCommand('docs', ['--export', target], {
              timeout: 90_000,
            })
            expect(result.exitCode, `stderr:\n${result.stderr}`).toBe(0)
            const files = await readdir(target)
            expect(files.filter((name) => name.endsWith('.md')).length).toBeGreaterThan(200)
            expect(files.filter((name) => !name.endsWith('.md'))).toEqual([EXPORT_MANIFEST])
            expect(result.stdout).not.toContain('# Publish llms.txt')
          })

          await test.step('CLI-DOCS-017: exports exactly one file per registered article, carrying its section, order and title', async () => {
            await expectExportMatchesRegistry(target)
          })

          await test.step('CLI-DOCS-018: the manifest carries the sidebar IA and the export index', async () => {
            const { sections: expectedSections } = registeredNav()
            const manifest = JSON.parse(
              await readFile(join(target, EXPORT_MANIFEST), 'utf8')
            ) as ExportManifest
            expect(manifest.format).toBe('sovrium-docs-export')
            expect(
              manifest.sections.map((section) => ({
                slug: section.slug,
                tab: section.tab,
                count: section.articles.length,
              }))
            ).toEqual(expectedSections)
            const written = (await readdir(target)).filter((name) => name !== EXPORT_MANIFEST)
            expect(manifest.files).toEqual(written.toSorted())
          })

          await test.step('CLI-DOCS-019: a second export is byte-identical to the first', async () => {
            const result = await captureCliCommand('docs', ['--export', twin], { timeout: 90_000 })
            expect(result.exitCode, `stderr:\n${result.stderr}`).toBe(0)
            const names = (await readdir(target)).toSorted()
            expect((await readdir(twin)).toSorted()).toEqual(names)
            for (const name of names) {
              const [a, b] = await Promise.all([
                readFile(join(target, name), 'utf8'),
                readFile(join(twin, name), 'utf8'),
              ])
              expect(b, `${name} differs between two runs`).toBe(a)
            }
          })

          await test.step('CLI-DOCS-020: a non-empty target is refused without --force', async () => {
            await writeFile(join(target, 'license.md'), AUTHORED_LICENSE)
            const before = (await readdir(target)).toSorted()
            const result = await captureCliCommand('docs', ['--export', target])
            expect(result.exitCode).not.toBe(0)
            expect(result.stderr).toContain('--force')
            expect((await readdir(target)).toSorted()).toEqual(before)
          })

          await test.step('CLI-DOCS-021: --force replaces what the export owns and nothing else', async () => {
            const pristine = await readFile(join(twin, 'llms-txt.md'), 'utf8')
            await writeFile(join(target, 'llms-txt.md'), 'Hand-edited — this must not survive.\n')
            const manifestPath = join(target, EXPORT_MANIFEST)
            const previous = JSON.parse(await readFile(manifestPath, 'utf8')) as ExportManifest
            await writeFile(join(target, 'retired-article.md'), '# Retired\n')
            await writeFile(
              manifestPath,
              JSON.stringify({ ...previous, files: [...previous.files, 'retired-article.md'] })
            )

            const result = await captureCliCommand('docs', ['--export', target, '--force'], {
              timeout: 90_000,
            })
            expect(result.exitCode, `stderr:\n${result.stderr}`).toBe(0)
            expect(await readFile(join(target, 'llms-txt.md'), 'utf8')).toBe(pristine)
            expect(await readdir(target)).not.toContain('retired-article.md')
            expect(await readFile(join(target, 'license.md'), 'utf8')).toBe(AUTHORED_LICENSE)
          })

          await test.step('CLI-DOCS-022: a bare --export and a conflicting mode are refused', async () => {
            const bare = await captureCliCommand('docs', ['--export'])
            expect(bare.exitCode).not.toBe(0)
            expect(bare.stderr).toContain('--export')

            const conflicting = join(root, 'conflict')
            const both = await captureCliCommand('docs', ['--export', conflicting, '--full'])
            expect(both.exitCode).not.toBe(0)
            expect(both.stderr).toContain('--full')
            expect(await readdir(root)).not.toContain('conflict')
          })

          await test.step('CLI-DOCS-028: exports no rail group above twenty articles, each article keeping its tab and its previous address', async () => {
            const previous = PREVIOUS_OVERSIZED_GROUPS
            const manifest = JSON.parse(
              await readFile(join(target, EXPORT_MANIFEST), 'utf8')
            ) as ExportManifest
            const oversized = manifest.sections
              .filter((section) => section.slug !== 'library' && section.articles.length > 20)
              .map((section) => `${section.slug} (${section.articles.length})`)
            expect(oversized).toEqual([])
            const tabOf = new Map(
              manifest.sections.flatMap((section) =>
                section.articles.map((article) => [article.slug, section.tab] as const)
              )
            )
            for (const group of previous) {
              for (const slug of group.slugs) {
                expect(tabOf.get(slug), `${group.section}/${slug}`).toBe(group.tab)
              }
            }
            const listed = await captureCliCommand('docs', ['--list-sections'])
            expect(listed.exitCode, listed.stderr).toBe(0)
            const newGroups = manifest.sections.filter(
              (section) =>
                section.slug !== 'cli-api' &&
                section.slug !== 'components' &&
                section.articles.some((article) =>
                  previous.some((group) => group.slugs.includes(article.slug))
                )
            )
            expect(newGroups.length).toBeGreaterThanOrEqual(2)
            for (const group of newGroups) {
              expect(listed.stdout).toContain(group.slug)
            }
            for (const [address, title] of [
              ['cli-api/bundle', '# Bundle an App'],
              ['cli-api/cli-import', '# Migrating From Another Tool'],
              ['cli-api/cli-library', '# The Library of Ready-Made Pieces'],
              ['components/drawer-component', '# The Drawer Component'],
              ['components/content-components', '# Content Components'],
            ] as const) {
              const article = await captureCliCommand('docs', [address])
              expect(article.exitCode, `${address}: ${article.stderr}`).toBe(0)
              expect(article.stdout, address).toContain(title)
            }
          })
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      }

      {
        await test.step('CLI-DOCS-REGRESSION-3: an agent can find a library entry in the manual and read how to install it — CLI-DOCS-025: search finds the entry by provider name', async () => {
          const result = await captureCliCommand('docs', ['search', 'qonto'])
          expect(result.exitCode).toBe(0)
          expect(result.stdout).toContain('library/connection-qonto')
        })

        await test.step('CLI-DOCS-023: the library section index lists entries by kind', async () => {
          const result = await captureCliCommand('docs', ['library'])
          expect(result.exitCode).toBe(0)
          expect(result.stdout).toContain('connection-qonto')
          expect(result.stdout).toContain('block-hero-centered')
          expect(result.stdout).toContain('recipe-form-to-brevo')
        })

        await test.step('CLI-DOCS-024: the entry article says how to install it', async () => {
          const result = await captureCliCommand('docs', ['library/connection-qonto'])
          expect(result.exitCode).toBe(0)
          expect(result.stdout).toContain('sovrium library add connection/qonto')
          expect(result.stdout).toContain('QONTO_SECRET_KEY')
        })
      }

      await test.step('CLI-DOCS-026: a colon key resolves, and an unknown one is refused', async () => {
        const result = await captureCliCommand('docs', ['config', 'pages[].meta.og:site_name'])
        expect(result.exitCode, result.stderr).toBe(0)
        expect(result.stdout).toContain('openGraph.siteName')
        const unknown = await captureCliCommand('docs', [
          'config',
          'pages[].meta.og:favourite_colour',
        ])
        expect(unknown.exitCode).not.toBe(0)
      })

      await test.step('CLI-DOCS-027: search matches an identifier spelled with underscores', async () => {
        const result = await captureCliCommand('docs', ['search', 'SOVRIUM_PREVIEW_TOKEN'])
        expect(result.exitCode, result.stderr).toBe(0)
        expect(result.stdout).toContain('configuration/env-vars-hosting')
        expect(result.stdout).toContain('SOVRIUM_PREVIEW_TOKEN')
        const lowerCase = await captureCliCommand('docs', ['search', 'page_view'])
        expect(lowerCase.exitCode, lowerCase.stderr).toBe(0)
        expect(lowerCase.stdout).toContain('analytics-events')
      })
    }
  )
})
