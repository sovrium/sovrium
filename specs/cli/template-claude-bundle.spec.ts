/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { cpSync, existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative, sep } from 'node:path'
import { test, expect } from '@playwright/test'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { templatesDir } from '@/specs/fixtures/templates'
import { SHARED_PART_MARKER, projectBriefSync } from '@/specs/helpers/project-notes'

const TEMPLATES_DIR = templatesDir()
/** The directory no template may check an agent into (CLI-CLAUDE-BUNDLE-002). */
const AGENT_DIRECTORY = join('.claude', 'agents')

/** Where `sovrium skills` writes; a template must carry neither (CLI-CLAUDE-BUNDLE-003). */
const SKILL_DIRECTORIES = [join('.claude', 'skills'), join('.agents', 'skills')] as const

/** Every spelling of the removed verb (CLI-CLAUDE-BUNDLE-006). */
const REMOVED_AGENT_INVOCATIONS: ReadonlyArray<ReadonlyArray<string>> = [
  [],
  ['list'],
  ['install', 'app-editor'],
]

/**
 * Enumerate per-template subdirectories that contain an `app.yaml` (or
 * `app.yml`). The src/templates/ layout is per-template subdirs, NOT flat YAML
 * files in `src/templates/`. Mirrors `listExampleTemplates()` in
 * `specs/cli/code-examples.spec.ts`.
 */
function listTemplates(): ReadonlyArray<string> {
  return readdirSync(TEMPLATES_DIR)
    .filter((entry) => statSync(join(TEMPLATES_DIR, entry)).isDirectory())
    .filter(
      (name) =>
        existsSync(join(TEMPLATES_DIR, name, 'app.yaml')) ||
        existsSync(join(TEMPLATES_DIR, name, 'app.yml'))
    )
}

/** The catalogue's slugs, in its key order — the set `init --template` accepts. */
function catalogSlugs(): ReadonlyArray<string> {
  return Object.keys(
    JSON.parse(readFileSync(join(TEMPLATES_DIR, 'catalog.json'), 'utf-8')) as Record<
      string,
      unknown
    >
  )
}

/**
 * Where the `beforeAll` of the describe below scaffolds every catalogue
 * template, one directory per slug. The brief a template project receives
 * is RENDERED by `sovrium init` from the template's config and prose, so the
 * criteria about it read the scaffold, never a file in the template tree.
 */
let scaffoldRoot = ''

/** Where every template's design records are exported (CLI-CLAUDE-BUNDLE-018..020). */
let exportRoot = ''

/** The design records Impeccable reads; `init` writes none of them (DEC-1876). */
const DESIGN_RECORD_SOURCES = new Set(['PRODUCT.md', 'DESIGN.md', '.impeccable'])

/**
 * Every catalogue template's design records, written by
 * `sovrium design-system app.yaml --format design-md --output DESIGN.md` into a
 * copy of its source tree with its committed records left out: the export
 * reads the `template.yaml` beside the config, as the committed records did.
 */
async function exportEveryTemplate(): Promise<void> {
  exportRoot = await mkdtemp(join(tmpdir(), 'sovrium-design-records-'))
  // One export at a time: each is quick alone, but nineteen at once on a loaded
  // machine outlive the harness watchdog.
  const failed: string[] = []
  for (const slug of catalogSlugs()) {
    const source = join(TEMPLATES_DIR, slug)
    const tree = join(exportRoot, slug)
    cpSync(source, tree, {
      recursive: true,
      filter: (path) => !DESIGN_RECORD_SOURCES.has(relative(source, path).split(sep)[0] ?? ''),
    })
    const result = await captureCliCommand(
      'design-system',
      ['app.yaml', '--format', 'design-md', '--output', 'DESIGN.md'],
      { cwd: tree, timeout: 120_000 }
    )
    if (result.exitCode !== 0) failed.push(`${slug} (${result.stderr.trim()})`)
  }
  if (failed.length > 0) {
    throw new Error(`sovrium design-system failed for: ${failed.join('; ')}`)
  }
}

/** A record the design-md export of `slug` holds, by its path relative to the template. */
function exportedRecord(slug: string, relPath: string): string {
  return readFileSync(join(exportRoot, slug, relPath), 'utf-8')
}

/**
 * The brief `sovrium init <dir> --template <slug>` wrote, as an AI client
 * loads it: `AGENTS.md`, else (before the portable layout) `CLAUDE.md`.
 */
function scaffoldBrief(slug: string): string {
  return projectBriefSync(join(scaffoldRoot, slug))
}

/** Every catalogue slug, scaffolded once into `scaffoldRoot`. */
async function scaffoldEveryTemplate(): Promise<void> {
  scaffoldRoot = await mkdtemp(join(tmpdir(), 'sovrium-claude-bundle-'))
  const results = await Promise.all(
    catalogSlugs().map(async (slug) => ({
      slug,
      // Every worker scaffolds the whole catalogue at once: on a loaded machine
      // an init outlives the harness's default 30-second watchdog.
      ...(await captureCliCommand('init', [join(scaffoldRoot, slug), '--template', slug], {
        timeout: 120_000,
      })),
    }))
  )
  const failed = results.filter((result) => result.exitCode !== 0)
  if (failed.length > 0) {
    throw new Error(
      `sovrium init failed for: ${failed.map((f) => `${f.slug} (${f.stderr.trim()})`).join('; ')}`
    )
  }
}

function describeDrift(groups: ReadonlyMap<string, ReadonlyArray<string>>): string {
  return [...groups.entries()]
    .map(([digest, slugs]) => `  ${digest.slice(0, 12)} → ${slugs.join(', ')}`)
    .join('\n')
}

/**
 * Lines mentioning `needle` — the unit for co-occurrence assertions. Anchoring
 * on one line (a markdown bullet, in practice) is what makes "the file states X
 * ABOUT Y" decidable: a bare substring check anywhere in a 2 KB document is
 * satisfied by any unrelated mention and so proves nothing.
 */
function linesMentioning(content: string, needle: string): ReadonlyArray<string> {
  return content.split('\n').filter((line) => line.includes(needle))
}

/**
 * Vocabulary that resolves a DISAGREEMENT between two sources.
 *
 * `authoritative` is deliberately absent. The shipped file calls `sovrium
 * schema` "the authoritative reference for every key", so accepting that word
 * would make CLI-CLAUDE-BUNDLE-007's precedence assertion pass against prose
 * that states no precedence rule at all.
 *
 * `don.t` matches the apostrophe with `.` deliberately: a literal `'` inside a
 * regex desynchronizes check-progress.ts's string scanner, which then loses the
 * enclosing test's tag AND the file's @regression test.
 */
const PRECEDENCE_VOCABULARY =
  /\bconflict|\bdisagree|\bwins\b|\bprecedence\b|\boverrides?\b|\bout of date\b|\bstale\b|\btrumps?\b|\bprevails?\b|\bdon.t match\b|\bsource of truth\b/i

/**
 * First line of the shared part every scaffolded template brief carries
 * verbatim. Each template's own head is rendered ABOVE this line, and the
 * identical platform guidance follows from here to EOF.
 */
const CLAUDE_MD_SHARED_TAIL_MARKER = SHARED_PART_MARKER

/** The canonical scaffolded template brief, from its shared-part marker to EOF. */
function readCanonicalClaudeMdTail(): string {
  const text = scaffoldBrief('hello-world')
  return text.slice(Math.max(0, text.indexOf(CLAUDE_MD_SHARED_TAIL_MARKER)))
}

/**
 * A line that tells the agent NOT to use `sovrium docs`. Scoped to a verb of
 * use sitting between the negation and the command, so a sentence such as
 * "so it can never describe a different one" is not mistaken for one.
 */
const DISCOURAGES_LOCAL_DOCS =
  /\b(do not|don.t|never|avoid)\b[^.\n]{0,40}\b(use|run|call|read|rely on)\b[^.\n]{0,40}sovrium docs/i

/**
 * CLI-CLAUDE-BUNDLE-007, factored so the @spec test and its @regression step
 * assert one thing. `label` names the file in every failure message.
 *
 * The order is the contract: `sovrium docs` describes the binary in the
 * project, the published corpus describes the latest release, so the local
 * manual is named first and the website only as the path for a client that
 * cannot run commands (Claude Desktop over `sovrium mcp` has no docs tool).
 */
function expectDocsSourceOrder(content: string, label: string): void {
  const localDocs = content.indexOf('sovrium docs')
  const noShell = content.search(/cannot run commands/i)
  const webIndex = content.indexOf('https://sovrium.com/llms.txt')

  expect(localDocs, `${label} must name \`sovrium docs\` as the manual`).toBeGreaterThan(-1)
  expect(
    webIndex,
    `${label} must still name the llms.txt index for clients without a shell`
  ).toBeGreaterThan(-1)
  expect(
    localDocs < webIndex,
    `${label} names the llms.txt index before \`sovrium docs\`; the local manual comes first`
  ).toBe(true)
  expect(
    noShell > localDocs && noShell < webIndex,
    `${label} must introduce the llms.txt index as the path for a client that cannot run commands`
  ).toBe(true)

  const discouraging = content.split('\n').filter((line) => DISCOURAGES_LOCAL_DOCS.test(line))
  expect(
    discouraging,
    `${label} tells the agent not to use \`sovrium docs\`:\n${discouraging.join('\n')}`
  ).toEqual([])

  // AND: the fallback keeps its two load-bearing conventions — the `.md` twin
  // (a page fetched as `.md` is ~30x smaller than its HTML) and the warning
  // against llms-full.txt (~3 MB in one call)
  expect(content, `${label} must document the \`.md\` twin of a docs page`).toMatch(
    /https:\/\/sovrium\.com\/[a-z]{2}\/docs\/[a-z0-9-]+\.md\b/
  )
  const fullCorpusLines = linesMentioning(content, 'llms-full.txt')
  expect(
    fullCorpusLines.some((line) =>
      // `don.t` matches the apostrophe with `.` deliberately: a literal `'`
      // inside a regex desynchronizes check-progress.ts's string scanner.
      /\bdo not\b|\bdon.t\b|\bnever\b|\bavoid\b|too (large|big)|\bMB\b/i.test(line)
    ),
    `${label} must name llms-full.txt only to warn against it:\n${fullCorpusLines.join('\n')}`
  ).toBe(true)

  // AND: a stated tie-breaker. The website describes the latest release; the
  // binary in the project may be another one.
  const schemaLines = linesMentioning(content, 'sovrium schema')
  expect(
    schemaLines.some((line) => PRECEDENCE_VOCABULARY.test(line)),
    `${label} states no rule for when the binary and the website disagree:\n${schemaLines.join('\n')}`
  ).toBe(true)
}

/** Templates whose scaffolded brief carries no shared-part marker at all. */
function templatesWithoutSharedTail(): ReadonlyArray<string> {
  return catalogSlugs().filter(
    (name) => !scaffoldBrief(name).includes(CLAUDE_MD_SHARED_TAIL_MARKER)
  )
}

/**
 * Group every scaffolded template's brief by the digest of its shared
 * part — the raw byte range from the marker line to EOF. Templates carrying no
 * marker are skipped here and reported by `templatesWithoutSharedTail()`
 * instead, so the two failure modes stay distinguishable.
 */
function claudeMdTailDigestGroups(): ReadonlyMap<string, ReadonlyArray<string>> {
  return catalogSlugs().reduce<Map<string, string[]>>((acc, name) => {
    const bytes = Buffer.from(scaffoldBrief(name), 'utf-8')
    const start = bytes.indexOf(CLAUDE_MD_SHARED_TAIL_MARKER)
    if (start === -1) return acc
    const digest = createHash('sha256').update(bytes.subarray(start)).digest('hex')
    const bucket = acc.get(digest)
    if (bucket) bucket.push(name)
    else acc.set(digest, [name])
    return acc
  }, new Map())
}

/**
 * E2E Tests for the Per-Template Claude Code Bundle
 *
 * Source: docs/user-stories/as-developer/cli/template-claude-bundle.md
 *
 * Every project scaffolded from a template receives a brief that `sovrium init`
 * renders from the template's config and its `template.yaml`: the template's
 * own head, then the same shared part a bare `init` writes. The brief is
 * `AGENTS.md`, with a `CLAUDE.md` that imports it; what the template says about
 * itself beyond its head lives in the scaffold's `PRODUCT.md`. The criteria
 * about that file read the SCAFFOLD — every catalogue template is initialised
 * once into a temporary directory before the tests run — so they hold whether
 * the file is copied from the tree or rendered from it. The template tree
 * itself carries nothing for an agent: the skills come from the binary
 * (`sovrium skills`, written by `init`), so a template carries no
 * `.claude/agents/` and no skill directory. There is no top-level `agents/`
 * directory and no `sovrium agents` command. The criteria about the skills' own
 * prose are in specs/cli/commands/skills.spec.ts
 * (CLI-COMMANDS-SKILLS-020..025).
 */

// ─── Explicit field ids are part of the bundle (ADR-036 D7) ───────────────
//
// A template is the first config a user owns, and what it demonstrates is
// what the AI editing it imitates. A field `id` is optional and filled in by
// ARRAY POSITION when omitted, so a table shipped without ids hands the
// project a positional identity the migration diff reads as a rename cascade
// the moment a field is inserted rather than appended.
//
// Two halves, and neither works alone: the templates have to SHOW explicit
// ids, and the `sovrium-data-model` skill has to SAY why (CLI-COMMANDS-SKILLS-022).

/**
 * Every table a template declares, as `{ label, table }` pairs.
 *
 * Reads the `config/tables/*.y*ml` partials AND any inline `tables:` array in
 * the root config, because the two layouts are both shipped and a check that
 * saw only one would report a clean tree while half of it drifted. A `$ref`
 * entry in the root array is skipped here — the file it names is read on its
 * own pass, so counting it twice would only duplicate a finding.
 */
function shippedTables(): ReadonlyArray<{ label: string; table: Record<string, unknown> }> {
  return listTemplates().flatMap((slug) => {
    const tablesDir = join(TEMPLATES_DIR, slug, 'config', 'tables')
    const partials = existsSync(tablesDir)
      ? readdirSync(tablesDir)
          .filter((name) => name.endsWith('.yaml') || name.endsWith('.yml'))
          .map((name) => ({
            label: `src/templates/${slug}/config/tables/${name}`,
            table: Bun.YAML.parse(readFileSync(join(tablesDir, name), 'utf-8')) as Record<
              string,
              unknown
            >,
          }))
      : []

    const rootPath = join(TEMPLATES_DIR, slug, 'app.yaml')
    const root = existsSync(rootPath)
      ? (Bun.YAML.parse(readFileSync(rootPath, 'utf-8')) as Record<string, unknown>)
      : {}
    const inline = Array.isArray(root.tables)
      ? root.tables
          .filter(
            (entry): entry is Record<string, unknown> =>
              typeof entry === 'object' && entry !== null && !('$ref' in entry)
          )
          .map((table, index) => ({
            label: `src/templates/${slug}/app.yaml tables[${index}]`,
            table,
          }))
      : []

    return [...partials, ...inline]
  })
}

/** One line per field missing an `id`, naming the file and the field. */
function fieldsWithoutIds(): ReadonlyArray<string> {
  return shippedTables().flatMap(({ label, table }) => {
    const fields = table.fields
    if (!Array.isArray(fields)) return []
    return fields
      .filter(
        (field): field is Record<string, unknown> =>
          typeof field === 'object' && field !== null && field.id === undefined
      )
      .map((field) => `  ${label} — field "${String(field.name)}" declares no id`)
  })
}

/** The keys every catalogue entry carries, in alphabetical order. */
const REQUIRED_CATALOG_KEYS = ['category', 'description', 'jobs', 'name', 'topics']

/** The keys a catalogue entry may carry beyond the five every entry has. */
const OPTIONAL_CATALOG_KEYS: ReadonlySet<string> = new Set([
  'headless',
  'archetype',
  'importFrom',
  'replaces',
  'formerly',
  'ready',
  'bringIn',
])

/**
 * CLI-CLAUDE-BUNDLE-005: an entry holds the five required keys and, at most, the
 * optional keys: `headless` (written only as `true`, on the API and MCP
 * templates), `archetype`, `importFrom`, `replaces`, `formerly`, `ready` (written
 * only as `true`, on a template that passed the ready-to-use bar) and `bringIn`
 * (the path of the page where a person brings their data in). Any other key
 * fails, an `agent` pairing above all.
 *
 * `jobs` says what the template does: a name and one sentence in English and in
 * French, and `need` where the gallery offers the template by need. Which needs
 * exist, and their place in `sovrium templates --json`, are CLI-TEMPLATES-010's.
 */
function expectCatalogEntryShape(slug: string, entry: Record<string, unknown>): void {
  const keys = Object.keys(entry).filter((key) => !OPTIONAL_CATALOG_KEYS.has(key))
  expect(keys.toSorted(), slug).toEqual(REQUIRED_CATALOG_KEYS)
  if ('headless' in entry) expect(entry['headless'], `${slug} headless`).toBe(true)
  if ('ready' in entry) expect(entry['ready'], `${slug} ready`).toBe(true)
  if ('bringIn' in entry) expect(entry['bringIn'], `${slug} bringIn`).toMatch(/^\/\S/)

  const { need, ...languages } = entry['jobs'] as Record<string, unknown>
  if (need !== undefined) expect(need, `${slug} jobs.need`).toMatch(/\S/)
  expect(languages, `${slug} jobs`).toEqual({
    en: { name: expect.stringMatching(/\S/), does: expect.stringMatching(/\S/) },
    fr: { name: expect.stringMatching(/\S/), does: expect.stringMatching(/\S/) },
  })
}

// ─── The design records a template scaffold carries (CLI-CLAUDE-BUNDLE-017..020) ──

/** `'`, spelled without the character: a literal one desynchronises check-progress.ts's string scanner. */
const APOSTROPHE = String.fromCharCode(39)

/** The eight sections of a DESIGN.md, in the order the format fixes. */
const DESIGN_MD_SECTIONS = [
  'Overview',
  'Colors',
  'Typography',
  'Layout',
  'Elevation & Depth',
  'Shapes',
  'Components',
  `Do${APOSTROPHE}s and Don${APOSTROPHE}ts`,
] as const

/** The prefix of the comment that marks a DESIGN.md as written by the export. */
const DESIGN_MD_GENERATED_PREFIX = '<!-- sovrium:generated design-md'

/** The design agent's schema comment, which the design-md export still writes into PRODUCT.md. */
const PRODUCT_SCHEMA_COMMENT = '<!-- impeccable:product-schema 1 -->'

/** The neutral marker a scaffold's business brief opens with (DEC-1876). */
const PRODUCT_BRIEF_MARKER = '<!-- sovrium:product-brief 1 -->'

/** The most bytes of brief a weak model reads on every turn (ADR-092 D4). */
const BRIEF_BUDGET_BYTES = 2048

/** The record each skills folder keeps of what it holds; it names its own folder, so it differs. */
const SKILLS_RECORD_FILE = '.sovrium-skills.json'

/** Every file under a skills folder, relative and sorted, its record left out. */
function skillFilesUnder(dir: string): ReadonlyArray<string> {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name !== SKILLS_RECORD_FILE)
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)))
    .toSorted()
}

/** The extra sections a template's `template.yaml` declares beyond its fixed ones. */
function templateSections(
  slug: string
): ReadonlyArray<{ readonly heading: string; readonly body: string }> {
  const manifest = Bun.YAML.parse(
    readFileSync(join(TEMPLATES_DIR, slug, 'template.yaml'), 'utf-8')
  ) as { readonly sections?: ReadonlyArray<{ readonly heading: string; readonly body: string }> }
  return manifest.sections ?? []
}

/**
 * An internal reference no public record may carry: a decision or growth id, a
 * user-story id, or the host of a self-hosted forge. A stranger reads each template at
 * `src/templates/<slug>/`.
 */
const INTERNAL_REFERENCE = /\b(DEC|GD)-\d+|\bUS-[A-Z]|\bgit\.(?!example\.)[a-z0-9-]+\.[a-z]{2,}/

/** The parts of a `template.yaml` a PRODUCT.md is drawn from. */
interface TemplateProse {
  readonly tagline: string
  readonly intro: string
  readonly audience: string
  readonly glance: ReadonlyArray<string>
}

/** The template's `template.yaml`, as committed. */
function templateProse(slug: string): TemplateProse {
  return Bun.YAML.parse(
    readFileSync(join(TEMPLATES_DIR, slug, 'template.yaml'), 'utf-8')
  ) as TemplateProse
}

/** The app name the scaffolded `app.yaml` declares. */
function scaffoldAppName(slug: string): string {
  const config = Bun.YAML.parse(readFileSync(join(scaffoldRoot, slug, 'app.yaml'), 'utf-8')) as {
    readonly name?: unknown
  }
  return String(config.name)
}

/** A record the scaffold of `slug` holds, by its path relative to the project. */
function scaffoldRecord(slug: string, relPath: string): string {
  return readFileSync(join(scaffoldRoot, slug, relPath), 'utf-8')
}

/** The body of one `## <heading>` section of a markdown record, trimmed; '' when absent. */
function sectionBody(markdown: string, heading: string): string {
  const start = markdown.indexOf(`\n## ${heading}\n`)
  if (start === -1) return ''
  const body = markdown.slice(start + heading.length + 5)
  const next = body.indexOf('\n## ')
  return (next === -1 ? body : body.slice(0, next)).trim()
}

/** The YAML front matter of a DESIGN.md, decoded; `{}` when the file opens with none. */
function designMdFrontMatter(markdown: string): Readonly<Record<string, unknown>> {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(markdown)
  return match === null ? {} : (Bun.YAML.parse(match[1]!) as Record<string, unknown>)
}

/** A DESIGN.md from its Dos and Donts heading to the narrative block that closes it. */
function dosAndDontsBlock(markdown: string): string {
  const start = markdown.indexOf(`\n## ${DESIGN_MD_SECTIONS[7]}\n`)
  const end = markdown.indexOf('<!-- sovrium:narrative:begin section="dos-and-donts"', start)
  return start === -1 || end === -1 ? '' : markdown.slice(start, end)
}

/** The distinct zone names a template's `config/design.yaml` declares; none when it has no zones. */
function declaredZones(slug: string): ReadonlyArray<string> {
  const designPath = join(TEMPLATES_DIR, slug, 'config', 'design.yaml')
  if (!existsSync(designPath)) return []
  const design = Bun.YAML.parse(readFileSync(designPath, 'utf-8')) as {
    readonly zones?: ReadonlyArray<{ readonly zone: string }>
  }
  return [...new Set((design.zones ?? []).map((entry) => entry.zone))]
}

/** The surface briefs below `<root>/.impeccable/surfaces/`, by file name; none when the folder is absent. */
function surfaceBriefs(root: string): ReadonlyArray<string> {
  const dir = join(root, '.impeccable', 'surfaces')
  return existsSync(dir) ? readdirSync(dir).toSorted() : []
}

/** Every design record of a project, as paths relative to it. */
function designRecordPaths(root: string): ReadonlyArray<string> {
  return [
    'PRODUCT.md',
    'DESIGN.md',
    join('.impeccable', 'design.json'),
    ...surfaceBriefs(root).map((name) => join('.impeccable', 'surfaces', name)),
  ]
}

test.describe('US-CLI-TEMPLATE-CLAUDE-BUNDLE: Per-Template Claude Code Bundle', () => {
  test.beforeAll(async () => {
    test.setTimeout(600_000)
    await scaffoldEveryTemplate()
    await exportEveryTemplate()
  })

  test.afterAll(async () => {
    if (scaffoldRoot !== '') await rm(scaffoldRoot, { recursive: true, force: true })
    if (exportRoot !== '') await rm(exportRoot, { recursive: true, force: true })
  })

  test(
    'CLI-CLAUDE-BUNDLE-001: every project scaffolded from a template carries a CLAUDE.md and a non-empty brief',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Every catalogue template, scaffolded with sovrium init --template
      const templates = catalogSlugs()
      expect(templates.length).toBeGreaterThan(0)

      // WHEN: Each scaffold's CLAUDE.md and brief are inspected
      // THEN: CLAUDE.md exists for Claude Code, and the brief a client loads
      //       (AGENTS.md, else CLAUDE.md) carries real guidance
      for (const name of templates) {
        const claudeMd = join(scaffoldRoot, name, 'CLAUDE.md')
        expect(existsSync(claudeMd), `${name} is missing CLAUDE.md`).toBe(true)
        expect(scaffoldBrief(name).trim().length, `${name} has an empty brief`).toBeGreaterThan(0)
      }
    }
  )

  test(
    'CLI-CLAUDE-BUNDLE-002: no template ships a .claude/agents/ directory',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The per-template subdirectories under src/templates/
      const templates = listTemplates()
      expect(templates.length).toBeGreaterThan(0)

      // WHEN: Each template tree is searched for a checked-in agent directory
      const withAgents = templates.filter((name) =>
        existsSync(join(TEMPLATES_DIR, name, AGENT_DIRECTORY))
      )

      // THEN: None carries one. Agent guidance comes from the binary as skills
      //       (`sovrium skills`, written by `init`); a copy checked into a template
      //       has no source, so it would drift and contradict the brief beside it.
      expect(
        withAgents,
        `these templates still check in ${AGENT_DIRECTORY}/: ${withAgents.join(', ')}`
      ).toEqual([])
    }
  )

  test(
    'CLI-CLAUDE-BUNDLE-003: no template checks in .claude/skills/ or .agents/skills/',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The per-template subdirectories under src/templates/
      const templates = listTemplates()
      expect(templates.length).toBeGreaterThan(0)

      // WHEN: Each template tree is searched for a skill directory
      const withSkills = templates.flatMap((name) =>
        SKILL_DIRECTORIES.filter((dir) => existsSync(join(TEMPLATES_DIR, name, dir))).map(
          (dir) => `${name}/${dir}`
        )
      )

      // THEN: None carries one. The skills are written from the binary that
      //       scaffolds the project, so a template copy would describe the
      //       version the template was last edited with instead.
      expect(
        withSkills,
        `these templates check in skill directories: ${withSkills.join(', ')}`
      ).toEqual([])

      // AND: POSITIVE CONTROL — the walk reads real template trees: it found
      //      every template the catalogue lists, each by its app.yaml
      expect([...templates].toSorted()).toEqual([...catalogSlugs()].toSorted())
    }
  )

  test(
    'CLI-CLAUDE-BUNDLE-004: every template brief names `sovrium skills`',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Every scaffolded template. A person who upgrades Sovrium needs to
      //        know the skills in `.claude/skills/` describe the version that
      //        wrote them, and how to refresh them.
      const templates = catalogSlugs()
      expect(templates.length).toBeGreaterThan(0)

      // WHEN: Each brief is searched for the verb
      const missing = templates.filter(
        (name) => linesMentioning(scaffoldBrief(name), 'sovrium skills').length === 0
      )

      // THEN: None opts out
      expect(
        missing,
        `these templates never name \`sovrium skills\`: ${missing.join(', ')}`
      ).toEqual([])
    }
  )

  test(
    'CLI-CLAUDE-BUNDLE-005: every catalog.json entry says what its template does in English and French, and carries no agent pairing key',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The machine-readable template catalog
      const catalog = JSON.parse(
        readFileSync(join(TEMPLATES_DIR, 'catalog.json'), 'utf-8')
      ) as Record<string, Record<string, unknown>>
      expect(Object.keys(catalog).length).toBeGreaterThan(0)

      // WHEN: Each entry's key set is inspected
      // THEN: There is no `agent` pairing key and the shape is exact — the bundle is
      // a tree artifact, never a catalog cross-reference — and `jobs` names the
      // template and says what it does in both languages
      for (const [slug, entry] of Object.entries(catalog)) {
        expectCatalogEntryShape(slug, entry)
      }
    }
  )

  test(
    'CLI-CLAUDE-BUNDLE-006: the top-level agents/ directory and every `sovrium agents` spelling are gone',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Agent guidance ships as per-template bundles and `sovrium skills`,
      //        never as agent templates
      // WHEN: The sources and spellings of an agent-template feature are probed, one
      // at a time
      const legacyDirExists = existsSync(join(process.cwd(), 'agents'))
      const results = await Promise.all(
        REMOVED_AGENT_INVOCATIONS.map(async (args) => ({
          args,
          exitCode: (await captureCliCommand('agents', args)).exitCode,
        }))
      )

      // THEN: Neither a bundled directory nor any form of the command exists
      expect(legacyDirExists, 'top-level agents/ directory must not be reintroduced').toBe(false)
      for (const { args, exitCode } of results) {
        expect(
          exitCode,
          `\`sovrium ${['agents', ...args].join(' ')}\` must not be a recognized command`
        ).not.toBe(0)
      }
    }
  )

  test(
    'CLI-CLAUDE-BUNDLE-007: the template brief names `sovrium docs` first and the published corpus only for clients without a shell',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the canonical scaffolded brief's shared part (CLI-CLAUDE-BUNDLE-009
      // proves the rest identical). CLI-COMMANDS-SKILLS-020 holds the same of the
      // skills.
      const claudeMd = readCanonicalClaudeMdTail()

      // WHEN: its guidance on where documentation comes from is read
      // THEN: `sovrium docs` is named first, the llms.txt index only after the
      // client-without-a-shell case, and nothing discourages the local manual
      expectDocsSourceOrder(claudeMd, 'the template brief')
    }
  )

  test(
    'CLI-CLAUDE-BUNDLE-009: every template brief carries the identical shared part',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Each scaffolded template brief opens with the template's own
      // preamble, then carries the same platform guidance verbatim from the
      // marker line to EOF
      const templates = catalogSlugs()
      expect(templates.length).toBeGreaterThan(0)

      // WHEN: The marker is located in every scaffold's brief
      const missing = templatesWithoutSharedTail()

      // THEN: No template opts out. A bespoke brief would silently miss every later
      // amendment to the shared guidance.
      expect(
        missing,
        `these templates' briefs carry no shared part (missing the marker line ` +
          `"${CLAUDE_MD_SHARED_TAIL_MARKER}"): ${missing.join(', ')}`
      ).toEqual([])

      // AND: The tails are byte-identical across the whole tree. Hashing raw bytes
      // from the marker onward catches CRLF/BOM drift too, which a line-by-line
      // comparison would not.
      //
      // This asserts the templates agree with EACH OTHER. That they also agree
      // with a bare scaffold is CLI-INIT-BUNDLE-003, which compares a template
      // brief's shared part with the one `sovrium init` writes without a
      // template; both come from one renderer (`generateAgentsMd`).
      const groups = claudeMdTailDigestGroups()
      expect(
        groups.size,
        `the shared brief part has drifted across templates — digest groups:\n${describeDrift(groups)}`
      ).toBe(1)
    }
  )

  test(
    'CLI-CLAUDE-BUNDLE-010: every field of every shipped template table declares an explicit id',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: every table shipped by every template, from both layouts
      const tables = shippedTables()

      // Vacuity floor: an unreadable tree or a layout this parse no longer
      // recognises would yield zero tables and pass trivially. The tree ships
      // more than forty; twenty leaves room to retire templates.
      expect(
        tables.length,
        'No shipped template tables were parsed — the layout changed, or the parse broke'
      ).toBeGreaterThan(20)

      // WHEN: each field is inspected for an explicit id
      const offenders = fieldsWithoutIds()

      // THEN: none is missing one. An id assigned by position is an identity
      // the author never sees and the migration diff nonetheless trusts.
      expect(
        offenders.join('\n'),
        `Shipped template tables leave field ids implicit, so the ids are positional:\n${offenders.join('\n')}`
      ).toBe('')
    }
  )

  test(
    'CLI-CLAUDE-BUNDLE-012: every template brief names `sovrium mcp` with `--project` on one line',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Every shipped template. ADR-036's loop is "pick a template → it runs
      //        locally → ask your own AI to change the config", and the AI cannot
      //        read the config surface it is editing unless the scaffolded project
      //        tells its owner how to connect one.
      const templates = catalogSlugs()
      expect(templates.length).toBeGreaterThan(0)

      // WHEN: Each brief is searched for a line carrying the invocation
      const missing = templates.filter((name) => {
        const content = scaffoldBrief(name)
        return !linesMentioning(content, 'sovrium mcp').some((line) => line.includes('--project'))
      })

      // THEN: None opts out. Anchoring on ONE line is what makes the claim decidable
      //       — a bare substring check over a 5 KB document is satisfied by
      //       `sovrium mcp` in one paragraph and `--project` in an unrelated one,
      //       which tells a reader nothing about how to invoke it.
      expect(
        missing,
        `these templates' briefs never name \`sovrium mcp\` with \`--project\` together: ${missing.join(', ')}`
      ).toEqual([])
    }
  )

  test(
    'CLI-CLAUDE-BUNDLE-014: every template brief says config writing is off until MCP_CONFIG_WRITE is set',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Every shipped template. The brief is read by a PERSON deciding
      //        whether to turn writing on, so what it owes them is the switch —
      //        ADR-022 A8 bound 1 makes the tools default-off, and a scaffolded
      //        project that never mentions the flag leaves its owner believing
      //        their AI either cannot write or already can.
      const templates = catalogSlugs()
      expect(templates.length).toBeGreaterThan(0)

      // WHEN: Each brief is searched for the variable
      const missing = templates.filter((name) => {
        const content = scaffoldBrief(name)
        return linesMentioning(content, 'MCP_CONFIG_WRITE').length === 0
      })

      // THEN: None opts out
      expect(missing, `these templates never name MCP_CONFIG_WRITE: ${missing.join(', ')}`).toEqual(
        []
      )

      // AND: POSITIVE CONTROL — the same documents still carry the `-012` line, so
      //      a run in which every brief had been emptied would fail here rather
      //      than sail through on two absences cancelling out
      const withoutInvocation = templates.filter((name) => {
        const content = scaffoldBrief(name)
        return !linesMentioning(content, 'sovrium mcp').some((line) => line.includes('--project'))
      })
      expect(withoutInvocation).toEqual([])
    }
  )

  test(
    'CLI-CLAUDE-BUNDLE-017: every template scaffold carries a PRODUCT.md drawn from its template.yaml, with the audience under Users',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Every catalogue template, scaffolded with sovrium init --template
      const templates = catalogSlugs()
      expect(templates.length).toBeGreaterThan(0)

      for (const slug of templates) {
        // WHEN: The scaffold's PRODUCT.md is read beside the template's own prose
        const product = scaffoldRecord(slug, 'PRODUCT.md')
        const prose = templateProse(slug)

        // THEN: It opens `# Product` (its marker is CLI-CLAUDE-BUNDLE-022's), on the web platform,
        // as a Sovrium configuration rendered on shadcn/ui
        expect(product.split('\n')[0], slug).toBe('# Product')
        expect(sectionBody(product, 'Platform'), slug).toBe('web')
        expect(sectionBody(product, 'Stack'), slug).toContain('Sovrium configuration (app.yaml')
        expect(sectionBody(product, 'Stack'), slug).toContain('shadcn/ui base-nova')

        // AND: The users are the audience the template names, word for word
        expect(
          prose.audience.trim().length,
          `${slug} template.yaml names no audience`
        ).toBeGreaterThan(0)
        expect(sectionBody(product, 'Users'), slug).toBe(prose.audience.trim())

        // AND: The purpose is the tagline and the intro, and every glance item
        //      is listed among the capabilities
        const purpose = sectionBody(product, 'Product Purpose')
        expect(purpose, slug).toContain(prose.tagline.trim())
        expect(purpose, slug).toContain(prose.intro.trim())
        const capabilities = sectionBody(product, 'Capabilities and Constraints')
        for (const item of prose.glance) {
          expect(capabilities, `${slug}: glance item missing`).toContain(
            item.trim().split('\n')[0]!
          )
        }
      }
    }
  )

  test(
    'CLI-CLAUDE-BUNDLE-018: the design-md export of every template names the app, with the eight sections in order and one shared Dos and Donts block, and a sidecar written no earlier',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Every catalogue template, exported with sovrium design-system --format design-md
      const templates = catalogSlugs()
      expect(templates.length).toBeGreaterThan(0)
      const dosAndDonts = new Map<string, string[]>()

      for (const slug of templates) {
        // WHEN: The exported DESIGN.md is read
        const design = exportedRecord(slug, 'DESIGN.md')

        // THEN: Its front matter decodes and names the app the template declares
        expect(designMdFrontMatter(design)['name'], slug).toBe(scaffoldAppName(slug))

        // AND: The generated marker follows the front matter, before the first section
        const marker = design.indexOf(DESIGN_MD_GENERATED_PREFIX)
        expect(marker, `${slug} has no generated marker`).toBeGreaterThan(0)
        expect(marker, slug).toBeLessThan(design.indexOf('\n## Overview\n'))

        // AND: The eight sections come in the order the format fixes, and no other
        const headings = [...design.matchAll(/^## (.+)$/gm)].map((match) => match[1])
        expect(headings, slug).toEqual([...DESIGN_MD_SECTIONS])

        // AND: The sidecar is of schema version 2 and was written after DESIGN.md
        const sidecarPath = join(exportRoot, slug, '.impeccable', 'design.json')
        const sidecar = JSON.parse(readFileSync(sidecarPath, 'utf-8')) as {
          readonly schemaVersion?: unknown
        }
        expect(sidecar.schemaVersion, slug).toBe(2)
        expect(statSync(sidecarPath).mtimeMs, slug).toBeGreaterThanOrEqual(
          statSync(join(exportRoot, slug, 'DESIGN.md')).mtimeMs
        )

        const block = dosAndDontsBlock(design)
        expect(block.length, `${slug} has no Dos and Donts block`).toBeGreaterThan(200)
        dosAndDonts.set(block, [...(dosAndDonts.get(block) ?? []), slug])
      }

      // AND: Every template carries the same Dos and Donts block, so every
      //      design agent is told the same way to change a Sovrium design
      expect(
        [...dosAndDonts.values()].map((slugs) => slugs.join(', ')),
        'the Dos and Donts block differs across templates'
      ).toHaveLength(1)
    }
  )

  test(
    'CLI-CLAUDE-BUNDLE-019: the design-md export of a template with zones writes one surface brief per zone stating its inferred Mode, Operate for the typeform product zone and Persuade for its public zone',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Every catalogue template, exported, and the zones each declares
      const templates = catalogSlugs()
      const zoned = templates.filter((slug) => declaredZones(slug).length > 0)
      // A control on the oracle: some templates do declare zones, so an
      // emptied zone reader cannot make the loop below vacuous
      expect(zoned).toContain('survey')

      for (const slug of templates) {
        // WHEN: The exported surface briefs are listed
        const briefs = surfaceBriefs(join(exportRoot, slug))

        // THEN: There is one per zone, and each states a Mode
        expect(briefs, `${slug} briefs vs zones`).toHaveLength(declaredZones(slug).length)
        for (const brief of briefs) {
          const text = exportedRecord(slug, join('.impeccable', 'surfaces', brief))
          expect(text, `${slug}/${brief}`).toMatch(/^Mode: (Operate|Read|Experience|Persuade)$/m)
        }
      }

      // AND: The typeform zones read as what they are: the responses are
      //      operated, the public side persuades
      const typeformModes = Object.fromEntries(
        surfaceBriefs(join(exportRoot, 'survey')).map((brief) => {
          const text = exportedRecord('survey', join('.impeccable', 'surfaces', brief))
          const zone = /The `([a-z-]+)` zone/.exec(text)?.[1] ?? brief
          return [zone, /^Mode: (\w+)$/m.exec(text)?.[1]]
        })
      )
      expect(typeformModes).toEqual({ product: 'Operate', public: 'Persuade' })
    }
  )

  test(
    'CLI-CLAUDE-BUNDLE-020: every template commits the design records the design-md export writes for it, byte for byte, and no record carries an internal reference',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Every catalogue template, exported, and its committed tree
      const templates = catalogSlugs()
      expect(templates.length).toBeGreaterThan(0)
      // A control on the oracle: the pattern does catch what it is for
      expect('as decided in DEC-1184').toMatch(INTERNAL_REFERENCE)
      expect('see US-CLI-COMMANDS-INIT').toMatch(INTERNAL_REFERENCE)

      for (const slug of templates) {
        const exported = join(exportRoot, slug)
        const committed = join(TEMPLATES_DIR, slug)

        // WHEN: The records of each are listed
        const records = designRecordPaths(exported)

        // THEN: The template commits the same set of surface briefs the export writes
        expect(surfaceBriefs(committed), slug).toEqual(surfaceBriefs(exported))

        for (const relPath of records) {
          // AND: Each committed record is the export's, byte for byte
          expect(existsSync(join(committed, relPath)), `${slug}/${relPath} is not committed`).toBe(
            true
          )
          const text = readFileSync(join(exported, relPath), 'utf-8')
          expect(readFileSync(join(committed, relPath), 'utf-8'), `${slug}/${relPath}`).toBe(text)

          // AND: Neither carries an internal reference
          expect(text.length, `${slug}/${relPath} is empty`).toBeGreaterThan(0)
          expect(INTERNAL_REFERENCE.exec(text)?.[0], `${slug}/${relPath}`).toBeUndefined()
        }
      }
    }
  )

  test(
    'CLI-CLAUDE-BUNDLE-022: every template scaffold carries no DESIGN.md and nothing under .impeccable/, and its PRODUCT.md opens with the business-brief marker',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Every catalogue template, scaffolded with sovrium init --template
      const templates = catalogSlugs()
      expect(templates.length).toBeGreaterThan(0)
      // A control on the oracle: the templates still commit the records the
      // scaffold must now leave out, so their absence is init's choice
      expect(existsSync(join(TEMPLATES_DIR, 'survey', 'DESIGN.md'))).toBe(true)

      for (const slug of templates) {
        // WHEN: The scaffold's root is read
        const product = scaffoldRecord(slug, 'PRODUCT.md')

        // THEN: The business brief opens with the neutral marker, not a design
        //       agent's schema comment
        expect(product.split('\n').slice(0, 3), slug).toEqual([
          '# Product',
          '',
          PRODUCT_BRIEF_MARKER,
        ])
        expect(product, slug).not.toContain(PRODUCT_SCHEMA_COMMENT)

        // AND: No design agent's records were written beside it
        expect(existsSync(join(scaffoldRoot, slug, 'DESIGN.md')), slug).toBe(false)
        expect(existsSync(join(scaffoldRoot, slug, '.impeccable')), slug).toBe(false)
      }
    }
  )

  test(
    'CLI-CLAUDE-BUNDLE-023: every template scaffold carries AGENTS.md naming the app, a CLAUDE.md importing it, the same skills in both folders and a .mcp.json running sovrium mcp',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Every catalogue template, scaffolded with sovrium init --template
      const templates = catalogSlugs()
      expect(templates.length).toBeGreaterThan(0)

      for (const slug of templates) {
        // WHEN: The scaffold's brief files are read
        const brief = scaffoldRecord(slug, 'AGENTS.md')
        const claudeMd = scaffoldRecord(slug, 'CLAUDE.md')

        // THEN: AGENTS.md is the brief and names the app the scaffold declares
        expect(brief, slug).toContain(scaffoldAppName(slug))

        // AND: CLAUDE.md is a pointer whose first line imports it
        expect(claudeMd.split('\n')[0], slug).toBe('@AGENTS.md')
        expect(Buffer.byteLength(claudeMd, 'utf8'), slug).toBeLessThan(200)

        // AND: The same skills, byte for byte, in both folders
        const agentsSkills = join(scaffoldRoot, slug, '.agents', 'skills')
        const claudeSkills = join(scaffoldRoot, slug, '.claude', 'skills')
        const agentsFiles = skillFilesUnder(agentsSkills)
        expect(agentsFiles, slug).toContain(join('sovrium-app', 'SKILL.md'))
        expect(skillFilesUnder(claudeSkills), slug).toEqual(agentsFiles)
        for (const file of agentsFiles) {
          expect(readFileSync(join(claudeSkills, file), 'utf-8'), `${slug}/${file}`).toBe(
            readFileSync(join(agentsSkills, file), 'utf-8')
          )
        }

        // AND: .mcp.json connects the project to sovrium mcp, and to nothing else
        const mcp = JSON.parse(scaffoldRecord(slug, '.mcp.json')) as {
          readonly mcpServers?: Readonly<Record<string, unknown>>
        }
        expect(mcp.mcpServers, slug).toEqual({
          sovrium: { command: 'sovrium', args: ['mcp', '--project', '.'] },
        })
      }
    }
  )

  test(
    'CLI-CLAUDE-BUNDLE-024: every template scaffold AGENTS.md is at most 2048 bytes, and each extra section of its template.yaml is carried by its PRODUCT.md under the same heading',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: Every catalogue template, scaffolded, and its extra sections
      const templates = catalogSlugs()
      const withSections = templates.filter((slug) => templateSections(slug).length > 0)
      // A control on the oracle: most templates do declare extra sections, so
      // an emptied section reader cannot make the second loop vacuous
      expect(withSections.length).toBeGreaterThan(5)

      for (const slug of templates) {
        // WHEN: The brief and the business brief are read
        const brief = scaffoldRecord(slug, 'AGENTS.md')
        const product = scaffoldRecord(slug, 'PRODUCT.md')

        // THEN: The brief fits what a weak model can read on every turn
        expect(Buffer.byteLength(brief, 'utf8'), slug).toBeLessThanOrEqual(BRIEF_BUDGET_BYTES)

        // AND: What the template says about itself moved to PRODUCT.md, heading
        //      and body, so nothing the brief no longer carries is lost
        for (const section of templateSections(slug)) {
          expect(sectionBody(product, section.heading), `${slug}: ${section.heading}`).toBe(
            section.body.trim()
          )
        }
      }
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression) ONE OPTIMIZED test verifying the per-template
  // Claude bundle end-to-end. Each @spec test is a test.step(). FS reads + one
  // CLI probe (no servers).
  // ==========================================================================

  test(
    'CLI-CLAUDE-BUNDLE-REGRESSION: every template carries a coherent Claude Code bundle',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      await test.step('CLI-CLAUDE-BUNDLE-001: every project scaffolded from a template carries a CLAUDE.md and a non-empty brief', async () => {
        const templates = catalogSlugs()
        expect(templates.length).toBeGreaterThan(0)
        for (const name of templates) {
          const claudeMd = join(scaffoldRoot, name, 'CLAUDE.md')
          expect(existsSync(claudeMd), `${name} is missing CLAUDE.md`).toBe(true)
          expect(scaffoldBrief(name).trim().length, `${name} has an empty brief`).toBeGreaterThan(0)
        }
      })

      await test.step('CLI-CLAUDE-BUNDLE-003: no template checks in .claude/skills/ or .agents/skills/', async () => {
        const templates = listTemplates()
        expect(templates.length).toBeGreaterThan(0)
        const withSkills = templates.flatMap((name) =>
          SKILL_DIRECTORIES.filter((dir) => existsSync(join(TEMPLATES_DIR, name, dir))).map(
            (dir) => `${name}/${dir}`
          )
        )
        expect(withSkills, `skill directories checked in: ${withSkills.join(', ')}`).toEqual([])
      })

      await test.step('CLI-CLAUDE-BUNDLE-005: every catalog.json entry says what its template does in English and French, and carries no agent pairing key', async () => {
        const catalog = JSON.parse(
          readFileSync(join(TEMPLATES_DIR, 'catalog.json'), 'utf-8')
        ) as Record<string, Record<string, unknown>>
        expect(Object.keys(catalog).length).toBeGreaterThan(0)
        for (const [slug, entry] of Object.entries(catalog)) {
          expectCatalogEntryShape(slug, entry)
        }
      })

      await test.step('CLI-CLAUDE-BUNDLE-006: the top-level agents/ directory and every `sovrium agents` spelling are gone', async () => {
        expect(existsSync(join(process.cwd(), 'agents'))).toBe(false)
        for (const args of REMOVED_AGENT_INVOCATIONS) {
          const { exitCode } = await captureCliCommand('agents', args)
          expect(exitCode, `sovrium agents ${args.join(' ')} must not be recognized`).not.toBe(0)
        }
      })

      await test.step('CLI-CLAUDE-BUNDLE-007: the template brief names `sovrium docs` first and the published corpus only for clients without a shell', async () => {
        expectDocsSourceOrder(readCanonicalClaudeMdTail(), 'the template brief')
      })

      await test.step('CLI-CLAUDE-BUNDLE-009: every template brief carries the identical shared part', async () => {
        const templates = catalogSlugs()
        expect(templates.length).toBeGreaterThan(0)
        const missing = templatesWithoutSharedTail()
        expect(
          missing,
          `these templates' briefs carry no shared part (missing the marker line ` +
            `"${CLAUDE_MD_SHARED_TAIL_MARKER}"): ${missing.join(', ')}`
        ).toEqual([])
        const groups = claudeMdTailDigestGroups()
        expect(
          groups.size,
          `the shared brief part has drifted across templates — digest groups:\n${describeDrift(groups)}`
        ).toBe(1)
      })

      await test.step('CLI-CLAUDE-BUNDLE-017: every template scaffold carries a PRODUCT.md drawn from its template.yaml, with the audience under Users', async () => {
        // GIVEN: Every catalogue template, scaffolded with sovrium init --template
        const templates = catalogSlugs()
        expect(templates.length).toBeGreaterThan(0)

        for (const slug of templates) {
          // WHEN: The scaffold's PRODUCT.md is read beside the template's own prose
          const product = scaffoldRecord(slug, 'PRODUCT.md')
          const prose = templateProse(slug)

          // THEN: It opens `# Product` (its marker is CLI-CLAUDE-BUNDLE-022's), on the web platform,
          // as a Sovrium configuration rendered on shadcn/ui
          expect(product.split('\n')[0], slug).toBe('# Product')
          expect(sectionBody(product, 'Platform'), slug).toBe('web')
          expect(sectionBody(product, 'Stack'), slug).toContain('Sovrium configuration (app.yaml')
          expect(sectionBody(product, 'Stack'), slug).toContain('shadcn/ui base-nova')

          // AND: The users are the audience the template names, word for word
          expect(
            prose.audience.trim().length,
            `${slug} template.yaml names no audience`
          ).toBeGreaterThan(0)
          expect(sectionBody(product, 'Users'), slug).toBe(prose.audience.trim())

          // AND: The purpose is the tagline and the intro, and every glance item
          //      is listed among the capabilities
          const purpose = sectionBody(product, 'Product Purpose')
          expect(purpose, slug).toContain(prose.tagline.trim())
          expect(purpose, slug).toContain(prose.intro.trim())
          const capabilities = sectionBody(product, 'Capabilities and Constraints')
          for (const item of prose.glance) {
            expect(capabilities, `${slug}: glance item missing`).toContain(
              item.trim().split('\n')[0]!
            )
          }
        }
      })

      await test.step('CLI-CLAUDE-BUNDLE-018: the design-md export of every template names the app, with the eight sections in order and one shared Dos and Donts block, and a sidecar written no earlier', async () => {
        // GIVEN: Every catalogue template, exported with sovrium design-system --format design-md
        const templates = catalogSlugs()
        expect(templates.length).toBeGreaterThan(0)
        const dosAndDonts = new Map<string, string[]>()

        for (const slug of templates) {
          // WHEN: The exported DESIGN.md is read
          const design = exportedRecord(slug, 'DESIGN.md')

          // THEN: Its front matter decodes and names the app the template declares
          expect(designMdFrontMatter(design)['name'], slug).toBe(scaffoldAppName(slug))

          // AND: The generated marker follows the front matter, before the first section
          const marker = design.indexOf(DESIGN_MD_GENERATED_PREFIX)
          expect(marker, `${slug} has no generated marker`).toBeGreaterThan(0)
          expect(marker, slug).toBeLessThan(design.indexOf('\n## Overview\n'))

          // AND: The eight sections come in the order the format fixes, and no other
          const headings = [...design.matchAll(/^## (.+)$/gm)].map((match) => match[1])
          expect(headings, slug).toEqual([...DESIGN_MD_SECTIONS])

          // AND: The sidecar is of schema version 2 and was written after DESIGN.md
          const sidecarPath = join(exportRoot, slug, '.impeccable', 'design.json')
          const sidecar = JSON.parse(readFileSync(sidecarPath, 'utf-8')) as {
            readonly schemaVersion?: unknown
          }
          expect(sidecar.schemaVersion, slug).toBe(2)
          expect(statSync(sidecarPath).mtimeMs, slug).toBeGreaterThanOrEqual(
            statSync(join(exportRoot, slug, 'DESIGN.md')).mtimeMs
          )

          const block = dosAndDontsBlock(design)
          expect(block.length, `${slug} has no Dos and Donts block`).toBeGreaterThan(200)
          dosAndDonts.set(block, [...(dosAndDonts.get(block) ?? []), slug])
        }

        // AND: Every template carries the same Dos and Donts block, so every
        //      design agent is told the same way to change a Sovrium design
        expect(
          [...dosAndDonts.values()].map((slugs) => slugs.join(', ')),
          'the Dos and Donts block differs across templates'
        ).toHaveLength(1)
      })

      await test.step('CLI-CLAUDE-BUNDLE-019: the design-md export of a template with zones writes one surface brief per zone stating its inferred Mode, Operate for the typeform product zone and Persuade for its public zone', async () => {
        // GIVEN: Every catalogue template, exported, and the zones each declares
        const templates = catalogSlugs()
        const zoned = templates.filter((slug) => declaredZones(slug).length > 0)
        // A control on the oracle: some templates do declare zones, so an
        // emptied zone reader cannot make the loop below vacuous
        expect(zoned).toContain('survey')

        for (const slug of templates) {
          // WHEN: The exported surface briefs are listed
          const briefs = surfaceBriefs(join(exportRoot, slug))

          // THEN: There is one per zone, and each states a Mode
          expect(briefs, `${slug} briefs vs zones`).toHaveLength(declaredZones(slug).length)
          for (const brief of briefs) {
            const text = exportedRecord(slug, join('.impeccable', 'surfaces', brief))
            expect(text, `${slug}/${brief}`).toMatch(/^Mode: (Operate|Read|Experience|Persuade)$/m)
          }
        }

        // AND: The typeform zones read as what they are: the responses are
        //      operated, the public side persuades
        const typeformModes = Object.fromEntries(
          surfaceBriefs(join(exportRoot, 'survey')).map((brief) => {
            const text = exportedRecord('survey', join('.impeccable', 'surfaces', brief))
            const zone = /The `([a-z-]+)` zone/.exec(text)?.[1] ?? brief
            return [zone, /^Mode: (\w+)$/m.exec(text)?.[1]]
          })
        )
        expect(typeformModes).toEqual({ product: 'Operate', public: 'Persuade' })
      })

      await test.step('CLI-CLAUDE-BUNDLE-020: every template commits the design records the design-md export writes for it, byte for byte, and no record carries an internal reference', async () => {
        const templates = catalogSlugs()
        expect(templates.length).toBeGreaterThan(0)
        expect('as decided in DEC-1184').toMatch(INTERNAL_REFERENCE)
        for (const slug of templates) {
          const exported = join(exportRoot, slug)
          const committed = join(TEMPLATES_DIR, slug)
          expect(surfaceBriefs(committed), slug).toEqual(surfaceBriefs(exported))
          for (const relPath of designRecordPaths(exported)) {
            expect(
              existsSync(join(committed, relPath)),
              `${slug}/${relPath} is not committed`
            ).toBe(true)
            const text = readFileSync(join(exported, relPath), 'utf-8')
            expect(readFileSync(join(committed, relPath), 'utf-8'), `${slug}/${relPath}`).toBe(text)
            expect(text.length, `${slug}/${relPath} is empty`).toBeGreaterThan(0)
            expect(INTERNAL_REFERENCE.exec(text)?.[0], `${slug}/${relPath}`).toBeUndefined()
          }
        }
      })

      await test.step('CLI-CLAUDE-BUNDLE-022: every template scaffold carries no DESIGN.md and nothing under .impeccable/, and its PRODUCT.md opens with the business-brief marker', async () => {
        // GIVEN: Every catalogue template, scaffolded with sovrium init --template
        const templates = catalogSlugs()
        expect(templates.length).toBeGreaterThan(0)
        // A control on the oracle: the templates still commit the records the
        // scaffold must now leave out, so their absence is init's choice
        expect(existsSync(join(TEMPLATES_DIR, 'survey', 'DESIGN.md'))).toBe(true)

        for (const slug of templates) {
          // WHEN: The scaffold's root is read
          const product = scaffoldRecord(slug, 'PRODUCT.md')

          // THEN: The business brief opens with the neutral marker, not a design
          //       agent's schema comment
          expect(product.split('\n').slice(0, 3), slug).toEqual([
            '# Product',
            '',
            PRODUCT_BRIEF_MARKER,
          ])
          expect(product, slug).not.toContain(PRODUCT_SCHEMA_COMMENT)

          // AND: No design agent's records were written beside it
          expect(existsSync(join(scaffoldRoot, slug, 'DESIGN.md')), slug).toBe(false)
          expect(existsSync(join(scaffoldRoot, slug, '.impeccable')), slug).toBe(false)
        }
      })

      await test.step('CLI-CLAUDE-BUNDLE-023: every template scaffold carries AGENTS.md naming the app, a CLAUDE.md importing it, the same skills in both folders and a .mcp.json running sovrium mcp', async () => {
        // GIVEN: Every catalogue template, scaffolded with sovrium init --template
        const templates = catalogSlugs()
        expect(templates.length).toBeGreaterThan(0)

        for (const slug of templates) {
          // WHEN: The scaffold's brief files are read
          const brief = scaffoldRecord(slug, 'AGENTS.md')
          const claudeMd = scaffoldRecord(slug, 'CLAUDE.md')

          // THEN: AGENTS.md is the brief and names the app the scaffold declares
          expect(brief, slug).toContain(scaffoldAppName(slug))

          // AND: CLAUDE.md is a pointer whose first line imports it
          expect(claudeMd.split('\n')[0], slug).toBe('@AGENTS.md')
          expect(Buffer.byteLength(claudeMd, 'utf8'), slug).toBeLessThan(200)

          // AND: The same skills, byte for byte, in both folders
          const agentsSkills = join(scaffoldRoot, slug, '.agents', 'skills')
          const claudeSkills = join(scaffoldRoot, slug, '.claude', 'skills')
          const agentsFiles = skillFilesUnder(agentsSkills)
          expect(agentsFiles, slug).toContain(join('sovrium-app', 'SKILL.md'))
          expect(skillFilesUnder(claudeSkills), slug).toEqual(agentsFiles)
          for (const file of agentsFiles) {
            expect(readFileSync(join(claudeSkills, file), 'utf-8'), `${slug}/${file}`).toBe(
              readFileSync(join(agentsSkills, file), 'utf-8')
            )
          }

          // AND: .mcp.json connects the project to sovrium mcp, and to nothing else
          const mcp = JSON.parse(scaffoldRecord(slug, '.mcp.json')) as {
            readonly mcpServers?: Readonly<Record<string, unknown>>
          }
          expect(mcp.mcpServers, slug).toEqual({
            sovrium: { command: 'sovrium', args: ['mcp', '--project', '.'] },
          })
        }
      })

      await test.step('CLI-CLAUDE-BUNDLE-024: every template scaffold AGENTS.md is at most 2048 bytes, and each extra section of its template.yaml is carried by its PRODUCT.md under the same heading', async () => {
        // GIVEN: Every catalogue template, scaffolded, and its extra sections
        const templates = catalogSlugs()
        const withSections = templates.filter((slug) => templateSections(slug).length > 0)
        // A control on the oracle: most templates do declare extra sections, so
        // an emptied section reader cannot make the second loop vacuous
        expect(withSections.length).toBeGreaterThan(5)

        for (const slug of templates) {
          // WHEN: The brief and the business brief are read
          const brief = scaffoldRecord(slug, 'AGENTS.md')
          const product = scaffoldRecord(slug, 'PRODUCT.md')

          // THEN: The brief fits what a weak model can read on every turn
          expect(Buffer.byteLength(brief, 'utf8'), slug).toBeLessThanOrEqual(BRIEF_BUDGET_BYTES)

          // AND: What the template says about itself moved to PRODUCT.md, heading
          //      and body, so nothing the brief no longer carries is lost
          for (const section of templateSections(slug)) {
            expect(sectionBody(product, section.heading), `${slug}: ${section.heading}`).toBe(
              section.body.trim()
            )
          }
        }
      })

      {
        await test.step('CLI-CLAUDE-BUNDLE-REGRESSION-2: templates ship explicit field ids — CLI-CLAUDE-BUNDLE-010: no shipped template table leaves a field id implicit', async () => {
          const tables = shippedTables()
          expect(tables.length).toBeGreaterThan(20)
          const offenders = fieldsWithoutIds()
          expect(offenders.join('\n')).toBe('')
        })
      }

      {
        await test.step('CLI-CLAUDE-BUNDLE-REGRESSION-3: every template brief tells a reader how to connect an AI over MCP — CLI-CLAUDE-BUNDLE-012: every template brief names the invocation', async () => {
          const templates = catalogSlugs()
          expect(templates.length).toBeGreaterThan(0)
          const missing = templates.filter((name) => {
            const content = scaffoldBrief(name)
            return !linesMentioning(content, 'sovrium mcp').some((line) =>
              line.includes('--project')
            )
          })
          expect(missing, `templates without the MCP line: ${missing.join(', ')}`).toEqual([])
        })
      }

      {
        await test.step('CLI-CLAUDE-BUNDLE-REGRESSION-4: every template brief says how config writing is switched on — CLI-CLAUDE-BUNDLE-014: every template brief names the write flag', async () => {
          const templates = catalogSlugs()
          expect(templates.length).toBeGreaterThan(0)
          const missing = templates.filter(
            (name) => linesMentioning(scaffoldBrief(name), 'MCP_CONFIG_WRITE').length === 0
          )
          expect(missing, `templates without the write flag: ${missing.join(', ')}`).toEqual([])
        })
      }

      {
        await test.step('CLI-CLAUDE-BUNDLE-REGRESSION-5: no template carries agent files, and every template brief names sovrium skills — CLI-CLAUDE-BUNDLE-002: no template ships a .claude/agents/ directory', async () => {
          const templates = listTemplates()
          expect(templates.length).toBeGreaterThan(0)
          const withAgents = templates.filter((name) =>
            existsSync(join(TEMPLATES_DIR, name, AGENT_DIRECTORY))
          )
          expect(
            withAgents,
            `templates with ${AGENT_DIRECTORY}/: ${withAgents.join(', ')}`
          ).toEqual([])
        })

        await test.step('CLI-CLAUDE-BUNDLE-004: every template brief names `sovrium skills`', async () => {
          const templates = catalogSlugs()
          expect(templates.length).toBeGreaterThan(0)
          const missing = templates.filter(
            (name) => linesMentioning(scaffoldBrief(name), 'sovrium skills').length === 0
          )
          expect(missing, `templates without \`sovrium skills\`: ${missing.join(', ')}`).toEqual([])
        })
      }
    }
  )
})
