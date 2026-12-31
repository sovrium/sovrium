#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Competitor Name Drift — the public product prose names competing products
 * only the way the naming rules allow.
 *
 * ## Why this check exists
 *
 * Sovrium imports data out of other tools and ships templates that receive it.
 * Naming a product to say what Sovrium imports from is the ordinary, nominative
 * use of a name; a template NAMED after the product, wording that claims to BE
 * it, or that reads as more open than a BSL 1.1 licence is, is what a vendor's
 * letter would quote. The rules below hold that line mechanically.
 *
 * ## The rules
 *
 *   - `open-alternative` (ENFORCING against a drain-only baseline): no "open
 *     alternative" and no "open-source alternative". The phrase is
 *     "self-hosted alternative", because "open" can be read as open source and
 *     the licence is BSL 1.1. The baseline lists the lines that still say it;
 *     it only shrinks (`--update-baseline` drops the rows whose line is gone,
 *     never adds one).
 *   - `imitation` (ENFORCING, zero): no "clone", "copy of", "same as", "just
 *     like" or "identical to" next to a tool's name.
 *   - `app-file-name` (ENFORCING, zero): inside the running app of a template
 *     (`app.yaml`, `config/**`, `seed/**`, of the generated tree, the overlays
 *     and the archetypes) a tool's name never appears outside a YAML comment.
 *     What a person sees in the running app is the business it serves, never
 *     the product it replaces.
 *   - `notice` (ENFORCING): the non-affiliation notice is in `TRADEMARK.md`, in
 *     `src/templates/README.md`, and in the README a tool template renders
 *     (`productNamesSection`, `src/cli/commands/init/template-mirror.ts`),
 *     word for word the constant `THIRD_PARTY_TRADEMARK_NOTICE`.
 *   - `vendor-named-template` (ENFORCING, a ratchet): a template is named for its
 *     job. No vendor's name and no "alternative" in its slug, its catalogue name,
 *     its `template.yaml` title, its catalogue description and topics or its
 *     gallery label (`jobs`, both languages). The templates named another way are
 *     listed by slug in `scripts/baselines/vendor-named-templates.json`: a listed
 *     slug excuses the slug and the catalogue name only, and the list only
 *     shrinks. A template that is specified and not built yet
 *     (`scripts/baselines/upcoming-templates.json`) has a slug alone: that slug is
 *     held, and nothing excuses it.
 *   - `demo-host` (ENFORCING, zero): no vendor and no "alternative" in a
 *     `<slug>.demo.sovrium.com` address written in the public prose.
 *   - `vendor-list` (ENFORCING): the vendor list places every tool
 *     `sovrium import` reads, and every tool a template's `migrate` names: one
 *     entry per tool, each entry checked.
 *
 * Names in a template's positioning (`template.yaml`), its `migrate` steps, the
 * import commands and the connection docs are legitimate: they say where data
 * comes from. No rule forbids a bare name in prose.
 *
 * ## Where the names come from
 *
 * One explicit list, `scripts/build/template-sources/vendors.yaml`, never a
 * template: a template named for its job says no vendor, and one may receive
 * data from several. In running prose a name that is an everyday word (its
 * `onlyAs` forms) is matched only in its unambiguous form (its domain), since
 * "Make the offer letter" is not a reference to a product; a slug, a name, a
 * title or a label is short enough that the word itself is refused.
 *
 * Skip flag: `--skip-competitor-names`.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as Schema from 'effect/Schema'
import { migrateEntries } from '@/cli/commands/init/template-migrate-section'
import {
  productNamesSection,
  THIRD_PARTY_TRADEMARK_NOTICE,
} from '@/cli/commands/init/template-mirror'
import { escapeRegExp } from '@/domain/kernel/sanitize/escape-regexp'
import { IMPORT_SOURCE_TOOLS } from '@/domain/models/import/import-source'
import { printStderr } from '@/infrastructure/logging/cli-output'
import {
  baselineUpdateRequested,
  diffAgainstBaseline,
  readBaseline,
  writeBaseline,
} from '../lib/drift/baseline'
import { canaryCensus, runCanaries, type Canary } from '../lib/drift/canaries'
import { assertFloors, censusLine } from '../lib/drift/floors'
import { REPO_ROOT, toRepoRelative, walkSync } from '../lib/drift/walk'
import { upcomingSlugs } from '../lib/template-names'
import { CATALOG_PATH, TEMPLATES_ROOT } from '../lib/template-root'
import {
  importToolCoverage,
  parseTemplateVendors,
  TEMPLATE_VENDORS_FILE,
  vendorInSlug,
  vendorInText,
} from '../lib/template-vendors'
import type { DriftOutcome } from '../lib/drift-types'
import type { TemplateVendor } from '../lib/template-vendors'
import type { TemplateManifest } from '@/cli/commands/init/template-manifest'

const CHECK = 'check-competitor-names'
const BASELINE_PATH = join(REPO_ROOT, 'scripts', 'baselines', 'competitor-names-baseline.json')
const NAMED_BASELINE_FILE = 'scripts/baselines/vendor-named-templates.json'
const UPDATE_COMMAND = 'bun run scripts/drift/check-competitor-names.ts --update-baseline'
const SOURCES = 'scripts/build/template-sources'

const PROSE_EXTENSIONS = ['.yaml', '.yml', '.md', '.json', '.ts']

// ---------------------------------------------------------------------------
// Pure predicates
// ---------------------------------------------------------------------------

/** Each letter as `[xX]`: case-insensitive words inside a case-sensitive pattern. */
const anyCase = (text: string): string =>
  [...text]
    .map((c) => (/[a-z]/i.test(c) ? `[${c.toLowerCase()}${c.toUpperCase()}]` : escapeRegExp(c)))
    .join('')

/** The pattern source that matches one vendor's name in prose, word-bounded. */
const vendorPatternSource = ({ name, onlyAs: forms }: TemplateVendor): string => {
  const body =
    forms === undefined ? escapeRegExp(name) : `(?:${forms.map((form) => anyCase(form)).join('|')})`
  return `(?<![\\w-])${body}(?![\\w-])`
}

const OPEN_ALTERNATIVE = /\bopen(?:[- ]source)? alternative\b/i

const IMITATION_LEADS = ['clone of', 'copy of', 'same as', 'just like', 'identical to']

/** The imitation pattern over a set of vendors. */
export const imitationPattern = (vendors: readonly TemplateVendor[]): RegExp => {
  const names = vendors.map(vendorPatternSource).join('|')
  const leads = IMITATION_LEADS.map(anyCase).join('|')
  return new RegExp(
    `\\b(?:${leads})\\s+(?:${anyCase('the')}\\s+)?(?:${names})|(?:${names})\\s+${anyCase('clone')}s?\\b`
  )
}

/** The bare-name pattern over a set of vendors. */
export const namePattern = (vendors: readonly TemplateVendor[]): RegExp =>
  new RegExp(`(?:${vendors.map(vendorPatternSource).join('|')})`)

/** The demo host of a template: `<slug>.demo.sovrium.com`. */
const DEMO_HOST = /([a-z0-9][a-z0-9-]*)\.demo\.sovrium\.com/gi

const ALTERNATIVE_WORD = /(?<![\p{L}\p{N}])alternatives?(?![\p{L}\p{N}])/iu

/** What makes a slug the name of a vendor's stand-in, or `undefined`. */
const offenceInSlug = (slug: string, vendors: readonly TemplateVendor[]): string | undefined =>
  vendorInSlug(slug, vendors) ?? (ALTERNATIVE_WORD.test(slug) ? 'alternative' : undefined)

/** The same for a short text: a name, a title, a label. */
const offenceInText = (text: string, vendors: readonly TemplateVendor[]): string | undefined =>
  vendorInText(text, vendors) ?? (ALTERNATIVE_WORD.test(text) ? 'alternative' : undefined)

export type Rule = 'open-alternative' | 'imitation' | 'app-file-name' | 'demo-host'

export interface Finding {
  readonly rule: Rule
  readonly path: string
  readonly line: number
  readonly text: string
}

/** A template app file: `app.yaml`, or anything under `config/` or `seed/` of an app root. */
export const isAppFile = (path: string): boolean =>
  /^(?:src\/templates\/[^/]+|scripts\/build\/template-sources\/overlays\/[^/]+\/tree|scripts\/build\/template-sources\/archetypes\/[^/]+\/tree)\/(?:app\.yaml$|config\/|seed\/)/.test(
    path
  )

const isYamlComment = (line: string): boolean => /^\s*#/.test(line)

/** Every finding in one file. Pure. */
export const scanFile = (
  path: string,
  text: string,
  patterns: {
    readonly imitation: RegExp
    readonly name: RegExp
    readonly vendors: readonly TemplateVendor[]
  }
): readonly Finding[] => {
  const appFile = isAppFile(path)
  const yaml = /\.ya?ml$/.test(path)
  return text.split('\n').flatMap((raw, index) => {
    const line = index + 1
    const found: Finding[] = []
    const at = (rule: Rule): Finding => ({ rule, path, line, text: raw.trim() })
    if (OPEN_ALTERNATIVE.test(raw)) found.push(at('open-alternative'))
    if (patterns.imitation.test(raw)) found.push(at('imitation'))
    if (appFile && !(yaml && isYamlComment(raw)) && patterns.name.test(raw))
      found.push(at('app-file-name'))
    const hosts = [...raw.matchAll(DEMO_HOST)].map((match) => match[1] as string)
    if (hosts.some((slug) => offenceInSlug(slug, patterns.vendors) !== undefined))
      found.push(at('demo-host'))
    return found
  })
}

/** Collapse whitespace, so a notice re-wrapped by a formatter still matches. */
const flat = (text: string): string => text.replace(/\s+/g, ' ')

export const containsNotice = (text: string): boolean =>
  flat(text).includes(flat(THIRD_PARTY_TRADEMARK_NOTICE))

/** The baseline key of an `open-alternative` finding: its file and its line's text. */
export const baselineKey = (finding: Finding): string => `${finding.path} :: ${finding.text}`

// ---------------------------------------------------------------------------
// What the templates are named
// ---------------------------------------------------------------------------

/** The texts of one shipped template that name or present it. */
export interface NamedTemplate {
  readonly slug: string
  /** The catalogue name. */
  readonly name: string
  /** The `template.yaml` title. */
  readonly title: string
  readonly description: string
  readonly topics: readonly string[]
  /** The gallery labels: `jobs` name and sentence, in each language. */
  readonly labels: readonly string[]
  /** The tool of each `template.yaml` `migrate` entry: where data comes from, free to name a vendor. */
  readonly migrateTools: readonly string[]
}

type Surface = 'slug' | 'name' | 'title' | 'description' | 'topic' | 'label'

export interface NamingFinding {
  readonly slug: string
  readonly surface: Surface
  readonly text: string
  /** The vendor named, or `alternative`. */
  readonly offence: string
}

/**
 * Every surface of one template that carries a vendor's name or the word
 * "alternative". A slug in `excused` excuses the slug and the catalogue name,
 * which are renamed together, and nothing else. Pure.
 */
export const namingFindings = (
  template: NamedTemplate,
  vendors: readonly TemplateVendor[],
  excused: ReadonlySet<string>
): readonly NamingFinding[] => {
  const { slug } = template
  const surfaces: readonly (readonly [Surface, string, string | undefined])[] = [
    ['slug', slug, offenceInSlug(slug, vendors)],
    ['name', template.name, offenceInText(template.name, vendors)],
    ['title', template.title, offenceInText(template.title, vendors)],
    ['description', template.description, offenceInText(template.description, vendors)],
    ...template.topics.map((topic) => ['topic', topic, offenceInSlug(topic, vendors)] as const),
    ...template.labels.map((label) => ['label', label, offenceInText(label, vendors)] as const),
  ]
  return surfaces.flatMap(([surface, text, offence]) =>
    offence === undefined || (excused.has(slug) && (surface === 'slug' || surface === 'name'))
      ? []
      : [{ slug, surface, text, offence }]
  )
}

/** The upcoming templates whose slug names a vendor or says "alternative". Pure. */
export const upcomingNamingFindings = (
  slugs: readonly string[],
  vendors: readonly TemplateVendor[]
): readonly NamingFinding[] =>
  slugs.flatMap((slug) => {
    const offence = offenceInSlug(slug, vendors)
    return offence === undefined ? [] : [{ slug, surface: 'slug', text: slug, offence }]
  })

/** The tools of a template's `migrate` that no listed vendor's name covers. Pure. */
export const unlistedMigrateTools = (
  { migrateTools }: Pick<NamedTemplate, 'migrateTools'>,
  vendors: readonly TemplateVendor[]
): readonly string[] => migrateTools.filter((tool) => vendorInText(tool, vendors) === undefined)

const asRecord = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}

const textOf = (value: unknown, where: string): string => {
  if (typeof value === 'string' && value.trim() !== '') return value
  throw new Error(`${CHECK}: ${where} is missing, so a name there would go unread`)
}

/** Every template the catalogue ships, with the texts that name it. Throws on a gap. */
export const shippedTemplates = (root: string): readonly NamedTemplate[] =>
  Object.entries(asRecord(JSON.parse(readFileSync(join(root, CATALOG_PATH), 'utf8')))).map(
    ([slug, value]) => {
      const entry = asRecord(value)
      const manifestFile = `${TEMPLATES_ROOT}/${slug}/template.yaml`
      const manifest = asRecord(Bun.YAML.parse(readFileSync(join(root, manifestFile), 'utf8')))
      const migrate = migrateEntries(manifest['migrate'] as TemplateManifest['migrate'])
      const jobs = asRecord(entry['jobs'])
      return {
        slug,
        name: textOf(entry['name'], `${slug}: name`),
        title: textOf(manifest['title'], `${manifestFile}: title`),
        description: textOf(entry['description'], `${slug}: description`),
        topics: Array.isArray(entry['topics']) ? entry['topics'].map(String) : [],
        labels: ['en', 'fr'].flatMap((language) =>
          ['name', 'does'].map((key) =>
            textOf(asRecord(jobs[language])[key], `${slug}: jobs.${language}.${key}`)
          )
        ),
        migrateTools: migrate.map((step, index) =>
          textOf(asRecord(step)['tool'], `${manifestFile}: the tool of migrate entry ${index + 1}`)
        ),
      }
    }
  )

// ---------------------------------------------------------------------------
// Canaries
// ---------------------------------------------------------------------------

const CANARY_VENDORS: readonly TemplateVendor[] = [
  { name: 'Airtable', importTools: [] },
  { name: 'Notion', importTools: [] },
  { name: 'Make', importTools: [], onlyAs: ['make.com'] },
  { name: 'Google Sheets', importTools: [] },
]
const CANARY_PATTERNS = {
  imitation: imitationPattern(CANARY_VENDORS),
  name: namePattern(CANARY_VENDORS),
  vendors: CANARY_VENDORS,
}

interface CanaryInput {
  readonly path: string
  readonly text: string
}

const flags = (input: CanaryInput): boolean =>
  scanFile(input.path, input.text, CANARY_PATTERNS).length > 0

export const COMPETITOR_NAME_CANARIES: readonly Canary<CanaryInput>[] = [
  {
    name: 'open alternative in a template positioning',
    input: {
      path: 'src/templates/x/template.yaml',
      text: 'tagline: An open alternative to Notion\n',
    },
    expect: 'flag',
    why: 'The ruling-D2 phrase is no longer refused, so it returns to the templates.',
  },
  {
    name: 'open-source alternative in an article',
    input: { path: 'src/docs/guides/a.md', text: 'The open-source alternative.\n' },
    expect: 'flag',
    why: 'The hyphenated variant, which a BSL licence makes false, is no longer refused.',
  },
  {
    name: 'imitation wording next to a tool',
    input: { path: 'README.md', text: 'It works just like Airtable.\n' },
    expect: 'flag',
    why: 'Wording that claims to be the product stopped matching.',
  },
  {
    name: 'a tool clone',
    input: { path: 'src/docs/guides/b.md', text: 'A Notion clone for teams.\n' },
    expect: 'flag',
    why: 'The "<Tool> clone" form stopped matching.',
  },
  {
    name: "a tool's name in a seed record",
    input: { path: 'src/templates/x/seed/tasks.yaml', text: '- title: Move off Airtable\n' },
    expect: 'flag',
    why: 'A tool name inside the running app is no longer seen.',
  },
  {
    name: "an everyday-word tool's domain in a page",
    input: { path: 'src/templates/x/config/pages/a.yaml', text: 'text: Built on make.com\n' },
    expect: 'flag',
    why: 'The unambiguous form of an everyday-word tool name stopped matching.',
  },
  {
    name: 'an everyday word in an automation',
    input: {
      path: 'src/templates/x/config/automations/a.yaml',
      text: 'description: Make the offer letter PDF.\n',
    },
    expect: 'silent',
    why: '"Make" as a verb reads as the product, so every template would fail.',
  },
  {
    name: 'a YAML comment in an app file',
    input: {
      path: 'src/templates/x/config/tables/a.yaml',
      text: '  # into Google Sheets; the key is FEED_KEY\n',
    },
    expect: 'silent',
    why: 'A comment, which the running app never shows, now fails the app-file rule.',
  },
  {
    name: 'the self-hosted alternative, naming the tool, in positioning',
    input: {
      path: 'src/templates/x/template.yaml',
      text: 'intro: A self-hosted alternative to Airtable; import with sovrium import fetch airtable.\n',
    },
    expect: 'silent',
    why: 'The legitimate positioning sentence now fails, so the rule forbids what the rulings allow.',
  },
  {
    name: "a vendor's name in a demo host",
    input: { path: 'src/docs/guides/c.md', text: 'See https://notion.demo.sovrium.com.\n' },
    expect: 'flag',
    why: 'A demo host may carry a vendor name again.',
  },
  {
    name: 'a "Coming from" text naming the vendor beside a job-named demo host',
    input: {
      path: 'src/templates/x/template.yaml',
      text: 'Coming from Airtable? See https://crm.demo.sovrium.com and sovrium import --from airtable.\n',
    },
    expect: 'silent',
    why: 'An import fact now fails, so a template could not say where data comes from.',
  },
]

/** A template named for its job, importing from a vendor: the shape every template should have. */
const JOB_NAMED: NamedTemplate = {
  slug: 'canary-crm',
  name: 'CRM',
  title: 'Fernhill & Co',
  description: 'Contacts, companies and deals.',
  topics: ['sovrium', 'crm'],
  labels: ['Contacts and deals', 'Contacts et affaires'],
  migrateTools: ['Airtable'],
}

/** The slug the canaries treat as listed in the baseline. */
const CANARY_EXCUSED: ReadonlySet<string> = new Set(['notion-alternative'])

const isMisnamed = (template: NamedTemplate): boolean =>
  namingFindings(template, CANARY_VENDORS, CANARY_EXCUSED).length > 0 ||
  unlistedMigrateTools(template, CANARY_VENDORS).length > 0

export const TEMPLATE_NAMING_CANARIES: readonly Canary<NamedTemplate>[] = [
  {
    name: "a vendor's name in a slug",
    input: { ...JOB_NAMED, slug: 'google-sheets-budget' },
    expect: 'flag',
    why: 'A template may be named after a vendor again, and its demo host with it.',
  },
  {
    name: 'an unlisted vendor in an "-alternative" slug',
    input: { ...JOB_NAMED, slug: 'acme-alternative' },
    expect: 'flag',
    why: 'The old naming passes for any vendor the list does not hold yet.',
  },
  {
    name: "a vendor's name in the catalogue name",
    input: { ...JOB_NAMED, name: 'CRM for Airtable' },
    expect: 'flag',
    why: 'The name `sovrium templates` prints may name a vendor again.',
  },
  {
    name: "a vendor's name in the title",
    input: { ...JOB_NAMED, title: 'Notion workspace' },
    expect: 'flag',
    why: 'The title a scaffolded project opens with may name a vendor.',
  },
  {
    name: "an everyday-word vendor's name in the French gallery label",
    input: { ...JOB_NAMED, labels: ['Workflows', 'Remplace Make'] },
    expect: 'flag',
    why: 'A gallery label may name a vendor, in one language or in both.',
  },
  {
    name: 'a listed slug whose gallery label names its vendor',
    input: {
      ...JOB_NAMED,
      slug: 'notion-alternative',
      name: 'Notion alternative',
      labels: ['Notion'],
    },
    expect: 'flag',
    why: 'A baseline row now excuses more than the slug and the catalogue name.',
  },
  {
    name: 'a listed slug and its catalogue name',
    input: { ...JOB_NAMED, slug: 'notion-alternative', name: 'Notion alternative' },
    expect: 'silent',
    why: 'The baseline is no longer read, so every template not renamed yet fails.',
  },
  {
    name: 'a template named for its job, importing from a vendor',
    input: JOB_NAMED,
    expect: 'silent',
    why: 'The naming the rule asks for fails, or an import fact is refused.',
  },
  {
    name: 'a template several listed vendors lead to',
    input: { ...JOB_NAMED, migrateTools: ['Airtable', 'Notion'] },
    expect: 'silent',
    why: 'A template may no longer explain how to come from more than one tool.',
  },
  {
    name: 'an unlisted vendor in the second place of migrate',
    input: { ...JOB_NAMED, migrateTools: ['Airtable', 'Acme Tables'] },
    expect: 'flag',
    why: 'Only the first tool of a template is checked, so the others name anything.',
  },
]

/** A booted template's data directory (`.sovrium*`) is runtime state, never prose. */
const isNotRuntimeState = (path: string): boolean => !/\/\.sovrium/.test(path)

// ---------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------

const BaselineSchema = Schema.Array(Schema.String)

const FLOORS = { proseFiles: 1500, appFiles: 800, vendors: 15, templates: 10, migrateTools: 10 }

export interface RunOptions {
  readonly argv?: readonly string[]
}

export const runCompetitorNames = (options: RunOptions = {}): DriftOutcome => {
  runCanaries(CHECK, COMPETITOR_NAME_CANARIES, flags)
  runCanaries(CHECK, TEMPLATE_NAMING_CANARIES, isMisnamed)

  const vendorList = parseTemplateVendors(
    readFileSync(join(REPO_ROOT, TEMPLATE_VENDORS_FILE), 'utf8')
  )
  const { vendors } = vendorList
  const patterns = { imitation: imitationPattern(vendors), name: namePattern(vendors), vendors }

  const files = [
    ...['src/templates', SOURCES, 'src/docs'].flatMap((dir) =>
      walkSync({
        root: join(REPO_ROOT, dir),
        extensions: PROSE_EXTENSIONS,
        filter: isNotRuntimeState,
      })
    ),
    join(REPO_ROOT, 'README.md'),
  ]
  const paths = files.map(toRepoRelative)
  const appFiles = paths.filter(isAppFile).length
  const findings = files.flatMap((file, index) =>
    scanFile(paths[index] as string, readFileSync(file, 'utf8'), patterns)
  )

  const templates = shippedTemplates(REPO_ROOT)
  const migrateTools = templates.flatMap((template) => template.migrateTools)

  assertFloors([
    {
      check: CHECK,
      name: 'public-prose file(s) read',
      actual: files.length,
      min: FLOORS.proseFiles,
      why: 'A root moved or the extension list stopped matching, so "no finding" would mean "read nothing".',
    },
    {
      check: CHECK,
      name: 'template app file(s) read',
      actual: appFiles,
      min: FLOORS.appFiles,
      why: 'isAppFile stopped matching the template trees, so the app-file rule would hold over nothing.',
    },
    {
      check: CHECK,
      name: 'vendor(s) in the vendor list',
      actual: vendors.length,
      min: FLOORS.vendors,
      why: 'The vendor list lost its rows, so every name rule would match next to nothing.',
    },
    {
      check: CHECK,
      name: 'template(s) in the catalogue',
      actual: templates.length,
      min: FLOORS.templates,
      why: 'The catalogue lost its entries, so the naming rule would hold over nothing.',
    },
    {
      check: CHECK,
      name: 'tool(s) read from the `migrate` of the templates',
      actual: migrateTools.length,
      min: FLOORS.migrateTools,
      why: 'A form of `migrate` stopped being read, so its tools would pass unchecked.',
    },
  ])

  const noticeHomes: readonly (readonly [string, string])[] = [
    ['TRADEMARK.md', readFileSync(join(REPO_ROOT, 'TRADEMARK.md'), 'utf8')],
    ['src/templates/README.md', readFileSync(join(REPO_ROOT, 'src/templates/README.md'), 'utf8')],
    [
      'the README of a tool template (productNamesSection)',
      productNamesSection({ migrate: { tool: 'Acme', steps: [] } }) ?? '',
    ],
  ]
  const missingNotice = noticeHomes
    .filter(([, text]) => !containsNotice(text))
    .map(([where]) => where)

  const openAlternative = findings.filter((f) => f.rule === 'open-alternative')
  const baseline = readBaseline(BASELINE_PATH, BaselineSchema, {
    check: CHECK,
    updateCommand: UPDATE_COMMAND,
  })
  const { added, removed } = diffAgainstBaseline(
    new Set(openAlternative.map(baselineKey)),
    baseline
  )
  const updating = baselineUpdateRequested(options.argv ?? [])
  if (updating) {
    // Drain only: a row leaves when its line is reworded, none is ever added.
    writeBaseline(
      BASELINE_PATH,
      baseline.filter((key) => !removed.includes(key))
    )
  }

  // A row is needed while its slug, or the catalogue name that goes with it, still offends.
  const namedBaseline = readBaseline(join(REPO_ROOT, NAMED_BASELINE_FILE), BaselineSchema, {
    check: CHECK,
    updateCommand: UPDATE_COMMAND,
  })
  const oldNamed = new Set(
    templates
      .flatMap((template) => namingFindings(template, vendors, new Set()))
      .filter(({ surface }) => surface === 'slug' || surface === 'name')
      .map(({ slug }) => slug)
  )
  const renamed = diffAgainstBaseline(oldNamed, namedBaseline).removed
  if (updating && renamed.length > 0) {
    writeBaseline(
      join(REPO_ROOT, NAMED_BASELINE_FILE),
      namedBaseline.filter((slug) => !renamed.includes(slug))
    )
  }
  const upcoming = upcomingSlugs(REPO_ROOT)
  const naming = [
    ...templates.flatMap((template) => namingFindings(template, vendors, new Set(namedBaseline))),
    ...upcomingNamingFindings(upcoming, vendors),
  ]
  const coverage = importToolCoverage(vendorList, IMPORT_SOURCE_TOOLS)
  const unlistedMigrate = templates.flatMap((template) =>
    unlistedMigrateTools(template, vendors).map((tool) => ({ slug: template.slug, tool }))
  )

  const zeroRules = findings.filter((f) => f.rule !== 'open-alternative')
  const newOpen = openAlternative.filter((f) => added.includes(baselineKey(f)))
  const failures = [...newOpen, ...zeroRules]

  censusLine('Competitor Name Drift', [
    `${files.length} public-prose file(s) read, ${appFiles} of them template app files`,
    `${vendors.length} vendor(s) listed, over ${IMPORT_SOURCE_TOOLS.length} import tool(s)`,
    `${templates.length} template(s) named, ${oldNamed.size} after a vendor, ${namedBaseline.length} baselined, ${renamed.length} drainable`,
    `${upcoming.length} upcoming template slug(s) read`,
    `${migrateTools.length} migrate tool(s) checked, ${templates.filter((template) => template.migrateTools.length > 1).length} template(s) with several`,
    `open-alternative ${openAlternative.length} line(s), ${baseline.length} baselined, ${removed.length} drainable`,
    `imitation ${findings.filter((f) => f.rule === 'imitation').length}, app-file-name ${findings.filter((f) => f.rule === 'app-file-name').length}, demo-host ${findings.filter((f) => f.rule === 'demo-host').length}`,
    `notice in ${noticeHomes.length - missingNotice.length}/${noticeHomes.length} home(s)`,
    `wording: ${canaryCensus(COMPETITOR_NAME_CANARIES)}`,
    `naming: ${canaryCensus(TEMPLATE_NAMING_CANARIES)}`,
    'not covered: strings inside .ts/.tsx under src/ outside src/templates and src/docs, a trailing YAML comment (read as content), a vendor absent from vendors.yaml or spelled differently there, demo hosts configured outside this repository',
  ])

  const problems = [
    ...failures.map((f) => `  ${f.path}:${f.line}  [${f.rule}]  ${f.text.slice(0, 140)}`),
    ...missingNotice.map(
      (where) => `  ${where}  [notice]  the non-affiliation notice is missing or reworded`
    ),
    ...naming.map(
      (f) =>
        `  ${f.slug}  [vendor-named-template]  its ${f.surface} says "${f.offence}": ${f.text.slice(0, 120)}`
    ),
    ...coverage.unlisted.map(
      (tool) => `  ${TEMPLATE_VENDORS_FILE}  [vendor-list]  sovrium import reads ${tool}: list it`
    ),
    ...coverage.unknown.map(
      (tool) =>
        `  ${TEMPLATE_VENDORS_FILE}  [vendor-list]  sovrium import reads no ${tool}: remove it`
    ),
    ...unlistedMigrate.map(
      ({ slug, tool }) =>
        `  ${slug}  [vendor-list]  its migrate tool "${tool}" names no listed vendor: list it in ${TEMPLATE_VENDORS_FILE}`
    ),
  ]
  if (problems.length === 0) {
    const drainable = [...removed, ...renamed]
    return {
      ok: true,
      report:
        `Competitor Name Drift: ${files.length} file(s), no imitation wording, no tool name in a template app, no new template named after a vendor, the notice in place.` +
        (drainable.length > 0
          ? `\n${drainable.length} baselined row(s) ${updating ? 'drained' : `are no longer needed: run \`${UPDATE_COMMAND}\` to drain them`} (${drainable.join(', ')}).`
          : ''),
    }
  }
  return {
    ok: false,
    report: [
      `Competitor Name Drift: ${problems.length} problem(s):`,
      '',
      ...problems,
      '',
      '  open-alternative: write "self-hosted alternative" (the licence is BSL 1.1, ruling D2).',
      '  imitation: say what Sovrium replaces or imports from, never that it is a copy of the product.',
      '  app-file-name: the running app shows the business it serves; the tool belongs in template.yaml.',
      '  notice: restore the sentence of THIRD_PARTY_TRADEMARK_NOTICE (src/cli/commands/init/template-mirror.ts).',
      '  vendor-named-template: name the template for its job (crm, survey); a vendor belongs in importFrom and migrate.',
      '  demo-host: a demo host carries the job name of its template.',
      `  vendor-list: every import tool is placed once in ${TEMPLATE_VENDORS_FILE}, under its vendor or in fileFormats.`,
      '  There is no ignore list; both baselines only drain, and a new template never gets a row.',
    ].join('\n'),
  }
}

if (import.meta.main) {
  try {
    const outcome = runCompetitorNames({ argv: process.argv.slice(2) })
    if (!outcome.ok) {
      printStderr(outcome.report)
      process.exit(1)
    }
    console.log(outcome.report)
  } catch (error: unknown) {
    printStderr(`${CHECK} failed: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(2)
  }
}
