#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Template generator
 *
 * Composes the templates under `src/templates/` from the sources under
 * `scripts/build/template-sources/`, and writes `src/templates/catalog.json`.
 *
 * Several templates share most of their tree: every tables tool gets the same
 * base, every forms tool the same skeleton. That shared tree is an ARCHETYPE
 * (`archetypes/<archetype>/tree/**`), and each template is an OVERLAY on one
 * (`overlays/<slug>/`): an `overlay.yaml` of index data, the template's own
 * `template.yaml`, and a `tree/**` whose files replace the archetype's file
 * for file. There is no YAML merge: a file in the overlay wins whole.
 *
 * Composition, per overlay:
 *
 *   archetype tree ⊕ overlay tree (overlay wins whole-file) − `drop`
 *   → every text file passes through `substitutions`, keys in sorted order
 *   → `template.yaml` is copied verbatim
 *
 * Templates that are not overlays are listed under `handWritten` in
 * `catalog.yaml`: their catalogue entry is copied verbatim and their tree under
 * `src/templates/<slug>/` is left alone.
 *
 * Every entry, overlay or handWritten, carries `jobs` (what the template does,
 * by need, in English and French), checked by `template-jobs.ts` and written
 * as the entry's last key. No job may name a vendor of `vendors.yaml`, and the
 * same list gives each tool of `importFrom` the name its `migrate` entry carries.
 * `catalog.yaml` also says which templates are `ready` and which page each
 * brings data in on (`bringIn`), checked by `template-ready.ts`.
 *
 * The output is byte-stable: every walk is sorted, nothing reads a clock or a
 * version, and a file is rewritten only when its bytes change. Stale files in
 * an overlay's output directory are deleted, except the design records
 * (`DESIGN.md`, `PRODUCT.md`, `.impeccable/**`, written by
 * `generate-template-design-records.ts`) and `.sovrium/**` (runtime data).
 *
 * Generated Assets Drift holds every file this writes (rows from
 * {@link templateGeneratedAssets}). Regenerate after editing the sources:
 *   bun run build:templates
 */

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, extname, join, resolve } from 'node:path'
import { migrateEntries } from '@/cli/commands/init/template-migrate-section'
import { TEMPLATE_NEEDS } from '@/cli/commands/templates-needs'
import { printStderr } from '@/infrastructure/logging/cli-output'
import {
  parseTemplateVendors,
  TEMPLATE_VENDORS_FILE,
  TemplateVendorsError,
  vendorSlug,
} from '../lib/template-vendors'
import { checkJobs } from './template-jobs'
import { readyFactsFrom, readyKeys, readyProblem } from './template-ready'
import type { TemplateVendor } from '../lib/template-vendors'
import type { TemplateJobs } from './template-jobs'
import type { ReadyFacts } from './template-ready'

const ROOT = resolve(import.meta.dir, '..', '..')

/** The sources, repo-relative. */
export const TEMPLATE_SOURCES_DIR = 'scripts/build/template-sources'

/** The output tree, repo-relative. */
const TEMPLATES_DIR = 'src/templates'

/** The catalogue this writes, repo-relative. */
const CATALOG_FILE = `${TEMPLATES_DIR}/catalog.json`

/** This generator, repo-relative, as Generated Assets Drift runs it. */
export const TEMPLATES_GENERATOR = 'scripts/build/generate-templates.ts'

/** The command a human runs to regenerate and commit. */
export const TEMPLATES_FIX = 'bun run build:templates'

/** The archetypes an overlay may name; `none` means the overlay brings its whole tree. */
export const ARCHETYPES = ['tables-base', 'automations', 'forms', 'none'] as const

/** The keys an `overlay.yaml` may hold. Anything else is a typo, and refused. */
const OVERLAY_KEYS = [
  'archetype',
  'name',
  'description',
  'category',
  'topics',
  'headless',
  'importFrom',
  'replaces',
  'formerly',
  'jobs',
  'drop',
  'substitutions',
] as const

/** The keys `catalog.yaml` may hold. */
const CATALOG_KEYS = ['order', 'handWritten', 'requireFetchOwners', 'ready', 'bringIn'] as const

/** Files read as text: line endings normalised to LF, substitutions applied. */
const TEXT_EXTENSIONS: ReadonlySet<string> = new Set([
  '.yaml',
  '.yml',
  '.md',
  '.json',
  '.svg',
  '.txt',
  '.css',
  '.html',
])

const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/** Output files another writer owns: never deleted, never registered here. */
export const isPreservedOutput = (path: string): boolean =>
  path === 'DESIGN.md' ||
  path === 'PRODUCT.md' ||
  path.startsWith('.impeccable/') ||
  path.startsWith('.sovrium/')

/** A source tree the generator refuses to compose. */
export class TemplateSourcesError extends Error {
  override readonly name = 'TemplateSourcesError'
}

const refuse = (message: string): never => {
  throw new TemplateSourcesError(message)
}

const byName = (a: string, b: string): number => a.localeCompare(b)

/** Every file under `dir`, as POSIX paths relative to it, sorted. Empty when `dir` is absent. */
const walk = (dir: string, prefix = ''): readonly string[] =>
  existsSync(dir)
    ? readdirSync(dir, { withFileTypes: true })
        .toSorted((a, b) => byName(a.name, b.name))
        .flatMap((entry) =>
          entry.isDirectory()
            ? walk(join(dir, entry.name), `${prefix}${entry.name}/`)
            : entry.isFile()
              ? [`${prefix}${entry.name}`]
              : []
        )
    : []

/** The overlay directories, sorted. */
const overlaySlugs = (root: string): readonly string[] => {
  const dir = join(root, TEMPLATE_SOURCES_DIR, 'overlays')
  return existsSync(dir)
    ? readdirSync(dir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .toSorted(byName)
    : []
}

// ---------------------------------------------------------------------------
// Reading the sources
// ---------------------------------------------------------------------------

type CatalogEntry = Readonly<Record<string, unknown>>

interface Overlay {
  readonly slug: string
  readonly archetype: (typeof ARCHETYPES)[number]
  readonly name: string
  readonly description: string
  readonly category: string
  readonly topics: readonly string[]
  readonly headless: boolean
  readonly importFrom: readonly string[]
  readonly replaces: readonly string[]
  readonly formerly: readonly string[]
  /** As written; {@link checkAllJobs} decides whether it holds. */
  readonly jobs: unknown
  readonly drop: readonly string[]
  readonly substitutions: Readonly<Record<string, string>>
}

interface CatalogSource extends ReadyFacts {
  readonly order: readonly string[]
  readonly handWritten: Readonly<Record<string, CatalogEntry>>
  readonly requireFetchOwners: boolean
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const parseYamlFile = (path: string, label: string): unknown => {
  if (!existsSync(path)) return refuse(`${label} is missing.`)
  try {
    return Bun.YAML.parse(readFileSync(path, 'utf8')) as unknown
  } catch (error) {
    return refuse(
      `${label} is not valid YAML: ${error instanceof Error ? error.message : String(error)}`
    )
  }
}

const unknownKeys = (
  value: Readonly<Record<string, unknown>>,
  allowed: readonly string[],
  label: string
): void => {
  const extra = Object.keys(value).filter((key) => !allowed.includes(key))
  if (extra.length > 0) refuse(`${label} has unknown key(s): ${extra.join(', ')}.`)
}

const stringField = (value: unknown, label: string): string =>
  typeof value === 'string' && value.trim().length > 0
    ? value
    : refuse(`${label} must be a non-empty string.`)

const stringList = (value: unknown, label: string, optional = true): readonly string[] =>
  value === undefined && optional
    ? []
    : Array.isArray(value) && value.every((item) => typeof item === 'string')
      ? (value as readonly string[])
      : refuse(`${label} must be a list of strings.`)

const readCatalog = (root: string): CatalogSource => {
  const label = `${TEMPLATE_SOURCES_DIR}/catalog.yaml`
  const raw = parseYamlFile(join(root, label), label)
  if (!isRecord(raw)) return refuse(`${label} must be a mapping.`)
  unknownKeys(raw, CATALOG_KEYS, label)
  const handWritten = raw['handWritten'] ?? {}
  if (!isRecord(handWritten)) return refuse(`${label}: handWritten must be a mapping.`)
  Object.entries(handWritten).forEach(([slug, entry]) => {
    if (!isRecord(entry)) refuse(`${label}: handWritten.${slug} must be a mapping.`)
  })
  const require = raw['requireFetchOwners'] ?? false
  if (typeof require !== 'boolean') refuse(`${label}: requireFetchOwners must be true or false.`)
  const facts = readyFactsFrom(raw)
  if (typeof facts === 'string') return refuse(`${label}: ${facts}.`)
  return {
    ...facts,
    order: stringList(raw['order'], `${label}: order`, false),
    handWritten: handWritten as Readonly<Record<string, CatalogEntry>>,
    requireFetchOwners: require === true,
  }
}

const readOverlay = (root: string, slug: string): Overlay => {
  const label = `${TEMPLATE_SOURCES_DIR}/overlays/${slug}/overlay.yaml`
  const raw = parseYamlFile(join(root, label), label)
  if (!isRecord(raw)) return refuse(`${label} must be a mapping.`)
  unknownKeys(raw, OVERLAY_KEYS, label)
  const { archetype } = raw
  if (!ARCHETYPES.includes(archetype as (typeof ARCHETYPES)[number])) {
    refuse(`${label}: archetype must be one of ${ARCHETYPES.join(', ')}.`)
  }
  const headless = raw['headless'] ?? false
  if (typeof headless !== 'boolean') refuse(`${label}: headless must be true or false.`)
  const substitutions = raw['substitutions'] ?? {}
  if (
    !isRecord(substitutions) ||
    !Object.values(substitutions).every((v) => typeof v === 'string')
  ) {
    refuse(`${label}: substitutions must map strings to strings.`)
  }
  const topics = stringList(raw['topics'], `${label}: topics`, false)
  if (topics.length === 0) refuse(`${label}: topics must not be empty.`)
  return {
    slug,
    archetype: archetype as (typeof ARCHETYPES)[number],
    name: stringField(raw['name'], `${label}: name`),
    description: stringField(raw['description'], `${label}: description`),
    category: stringField(raw['category'], `${label}: category`),
    topics,
    headless: headless === true,
    importFrom: stringList(raw['importFrom'], `${label}: importFrom`),
    replaces: stringList(raw['replaces'], `${label}: replaces`),
    formerly: stringList(raw['formerly'], `${label}: formerly`),
    jobs: raw['jobs'],
    drop: stringList(raw['drop'], `${label}: drop`),
    substitutions: substitutions as Readonly<Record<string, string>>,
  }
}

/** The vendors no job may name, from `vendors.yaml`. */
const readVendors = (root: string): readonly TemplateVendor[] => {
  const path = join(root, TEMPLATE_VENDORS_FILE)
  if (!existsSync(path)) return refuse(`${TEMPLATE_VENDORS_FILE} is missing.`)
  try {
    return parseTemplateVendors(readFileSync(path, 'utf8')).vendors
  } catch (error) {
    if (error instanceof TemplateVendorsError) return refuse(error.message)
    return refuse(`${TEMPLATE_VENDORS_FILE} is not valid YAML: ${String(error)}`)
  }
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

/** The engine vocabulary the overlays are checked against; injected by the test. */
export interface ImportVocabulary {
  readonly tools: readonly string[]
  readonly fetchSources: readonly { readonly scheme: string; readonly tool: string }[]
}

const engineVocabulary = async (): Promise<ImportVocabulary> => {
  const { IMPORT_SOURCE_TOOLS, IMPORT_FETCH_SOURCES } =
    await import('@/domain/models/import/import-source')
  return { tools: IMPORT_SOURCE_TOOLS, fetchSources: IMPORT_FETCH_SOURCES }
}

const duplicates = (values: readonly string[]): readonly string[] =>
  [...new Set(values.filter((value, index) => values.indexOf(value) !== index))].toSorted(byName)

/**
 * A `formerly` slug still scaffolds its template, so it must name nothing else:
 * no live template, no other overlay's former name, no retired (`replaces`) name.
 */
const validateFormerly = (
  overlays: readonly Overlay[],
  live: readonly string[],
  replaced: readonly string[]
): void => {
  const former = overlays.flatMap((overlay) => [...new Set(overlay.formerly)])
  const formerLive = former.filter((slug) => live.includes(slug))
  if (formerLive.length > 0) {
    refuse(`A formerly slug is still a live template: ${formerLive.join(', ')}.`)
  }
  const formerTwice = duplicates(former)
  if (formerTwice.length > 0) {
    refuse(`A formerly slug is claimed by two overlays: ${formerTwice.join(', ')}.`)
  }
  const formerReplaced = former.filter((slug) => replaced.includes(slug))
  if (formerReplaced.length > 0) {
    refuse(`A formerly slug is also a replaced slug: ${formerReplaced.join(', ')}.`)
  }
}

const validate = (
  root: string,
  catalog: CatalogSource,
  overlays: readonly Overlay[],
  vocabulary: ImportVocabulary
): void => {
  const overlayNames = overlays.map((overlay) => overlay.slug)
  const handWrittenNames = Object.keys(catalog.handWritten)
  const live = [...overlayNames, ...handWrittenNames]

  const badSlugs = [...live, ...overlays.flatMap((o) => [...o.replaces, ...o.formerly])].filter(
    (s) => !KEBAB.test(s)
  )
  if (badSlugs.length > 0) refuse(`Slugs must be kebab-case: ${badSlugs.join(', ')}.`)

  const both = overlayNames.filter((slug) => handWrittenNames.includes(slug))
  if (both.length > 0) refuse(`Both an overlay and a handWritten entry: ${both.join(', ')}.`)

  const orderDuplicates = duplicates(catalog.order)
  if (orderDuplicates.length > 0) {
    refuse(`catalog.yaml order lists a slug twice: ${orderDuplicates.join(', ')}.`)
  }
  const missing = live.filter((slug) => !catalog.order.includes(slug)).toSorted(byName)
  const unknown = catalog.order.filter((slug) => !live.includes(slug))
  if (missing.length > 0 || unknown.length > 0) {
    refuse(
      `catalog.yaml order must equal the overlays plus the handWritten entries.` +
        (missing.length > 0 ? ` Not in order: ${missing.join(', ')}.` : '') +
        (unknown.length > 0 ? ` Neither an overlay nor handWritten: ${unknown.join(', ')}.` : '')
    )
  }

  overlays
    .filter((overlay) => overlay.archetype !== 'none')
    .forEach((overlay) => {
      const dir = join(root, TEMPLATE_SOURCES_DIR, 'archetypes', overlay.archetype, 'tree')
      if (!existsSync(dir)) {
        refuse(
          `overlays/${overlay.slug} names archetype ${overlay.archetype}, but archetypes/${overlay.archetype}/tree/ does not exist.`
        )
      }
    })

  const replaced = overlays.flatMap((overlay) => overlay.replaces)
  const replacedTwice = duplicates(replaced)
  if (replacedTwice.length > 0) refuse(`A slug is replaced twice: ${replacedTwice.join(', ')}.`)
  // A retired name may come back as a template once no `replaces` list holds it,
  // so the refusal names the list to take it out of.
  const replacedLive = overlays.flatMap((overlay) =>
    overlay.replaces
      .filter((slug) => live.includes(slug))
      .map((slug) => `${slug} (in replaces of overlays/${overlay.slug})`)
  )
  if (replacedLive.length > 0) {
    refuse(`A replaced slug is still a live template: ${replacedLive.join(', ')}.`)
  }
  validateFormerly(overlays, live, replaced)

  overlays.forEach((overlay) => {
    const notTools = overlay.importFrom.filter((tool) => !vocabulary.tools.includes(tool))
    if (notTools.length > 0) {
      refuse(
        `overlays/${overlay.slug}: importFrom names ${notTools.join(', ')}, which sovrium import does not read.`
      )
    }
  })
  const claimedTwice = duplicates(overlays.flatMap((overlay) => [...new Set(overlay.importFrom)]))
  if (claimedTwice.length > 0) {
    refuse(`Two overlays claim the same import tool: ${claimedTwice.join(', ')}.`)
  }
  if (overlays.length > 0 && catalog.requireFetchOwners) {
    const claimed = new Set(overlays.flatMap((overlay) => overlay.importFrom))
    const unowned = vocabulary.fetchSources.filter((source) => !claimed.has(source.tool))
    if (unowned.length > 0) {
      refuse(
        `No overlay imports from fetch scheme(s): ${unowned.map((s) => `${s.scheme} (${s.tool})`).join(', ')}.`
      )
    }
  }
}

/**
 * Every entry's jobs, checked against the needs and the vendors, keyed by slug.
 */
const checkAllJobs = (
  catalog: CatalogSource,
  overlays: readonly Overlay[],
  vendors: readonly TemplateVendor[]
): ReadonlyMap<string, TemplateJobs> => {
  const sources: readonly (readonly [string, string, unknown])[] = [
    ...Object.entries(catalog.handWritten).map(
      ([slug, entry]) => [slug, `catalog.yaml handWritten.${slug}`, entry['jobs']] as const
    ),
    ...overlays.map((overlay) => [overlay.slug, `overlays/${overlay.slug}`, overlay.jobs] as const),
  ]
  return new Map(
    sources.map(([slug, label, jobs]) => {
      const checked = checkJobs(jobs, TEMPLATE_NEEDS, vendors)
      return [slug, typeof checked === 'string' ? refuse(`${label}: ${checked}.`) : checked]
    })
  )
}

/** How a tool of `importFrom` is called in `migrate`: its vendor's name, or its own for a file format. */
const migrateToolName = (tool: string, vendors: readonly TemplateVendor[]): string =>
  vendors.find((vendor) => vendor.importTools.includes(tool))?.name ?? tool

/**
 * Decode every manifest, and refuse one that does not say how to come from a tool its overlay
 * claims. The other way round is fine: a `migrate` entry may come before the claim, and a tool
 * read from an exported file has one too.
 */
const checkManifests = async (
  root: string,
  overlays: readonly Overlay[],
  vendors: readonly TemplateVendor[]
): Promise<void> => {
  const { decodeTemplateManifest } = await import('@/cli/commands/init/template-manifest')
  overlays.forEach((overlay) => {
    const label = `${TEMPLATE_SOURCES_DIR}/overlays/${overlay.slug}/template.yaml`
    const path = join(root, label)
    if (!existsSync(path)) refuse(`${label} is missing.`)
    const decoded = decodeTemplateManifest(readFileSync(path, 'utf8'))
    if (decoded._tag === 'Failure') return refuse(`${label}: ${decoded.failure.message}`)
    const told = new Set(
      migrateEntries(decoded.success.migrate).map((entry) => vendorSlug(entry.tool))
    )
    overlay.importFrom.forEach((tool) => {
      const name = migrateToolName(tool, vendors)
      if (!told.has(vendorSlug(name))) {
        refuse(
          `overlays/${overlay.slug}: importFrom holds ${tool}, but template.yaml does not say how to come from it. ` +
            `Add a migrate entry with tool: ${name} and its steps (one entry per tool, as a list when there are several).`
        )
      }
    })
  })
}

// ---------------------------------------------------------------------------
// Composition
// ---------------------------------------------------------------------------

const isText = (path: string): boolean => TEXT_EXTENSIONS.has(extname(path).toLowerCase())

const substitute = (text: string, substitutions: Readonly<Record<string, string>>): string =>
  Object.keys(substitutions)
    .toSorted(byName)
    .reduce((acc, key) => acc.replaceAll(key, substitutions[key] ?? key), text)

const dropped = (path: string, drop: readonly string[]): boolean =>
  drop.some((entry) => (entry.endsWith('/') ? path.startsWith(entry) : path === entry))

/** One overlay's output files, `[path relative to the template, bytes]`, sorted by path. */
const composeOverlay = (root: string, overlay: Overlay): ReadonlyMap<string, Buffer> => {
  const sources = join(root, TEMPLATE_SOURCES_DIR)
  const archetypeTree =
    overlay.archetype === 'none' ? '' : join(sources, 'archetypes', overlay.archetype, 'tree')
  const overlayTree = join(sources, 'overlays', overlay.slug, 'tree')
  const origin = new Map<string, string>([
    ...(archetypeTree === ''
      ? []
      : walk(archetypeTree).map((path) => [path, join(archetypeTree, path)] as const)),
    ...walk(overlayTree).map((path) => [path, join(overlayTree, path)] as const),
  ])
  if (origin.has('template.yaml')) {
    refuse(
      `overlays/${overlay.slug}: template.yaml belongs beside overlay.yaml, never inside a tree/.`
    )
  }
  const unmatched = overlay.drop.filter(
    (entry) => ![...origin.keys()].some((p) => dropped(p, [entry]))
  )
  if (unmatched.length > 0) {
    refuse(`overlays/${overlay.slug}: drop names nothing the tree holds: ${unmatched.join(', ')}.`)
  }
  const files = [...origin]
    .filter(([path]) => !dropped(path, overlay.drop))
    .map(([path, source]): readonly [string, Buffer] => {
      const bytes = readFileSync(source)
      return isText(path)
        ? [
            path,
            Buffer.from(
              substitute(bytes.toString('utf8').replaceAll('\r\n', '\n'), overlay.substitutions)
            ),
          ]
        : [path, bytes]
    })
  const manifest = readFileSync(join(sources, 'overlays', overlay.slug, 'template.yaml'))
  return new Map(
    [...files, ['template.yaml', manifest] as const].toSorted(([a], [b]) => byName(a, b))
  )
}

const catalogEntry = (
  overlay: Overlay,
  facts: ReadyFacts,
  jobs: TemplateJobs | undefined
): CatalogEntry => ({
  name: overlay.name,
  description: overlay.description,
  category: overlay.category,
  topics: overlay.topics,
  ...(overlay.headless ? { headless: true } : {}),
  archetype: overlay.archetype,
  ...(overlay.importFrom.length > 0 ? { importFrom: overlay.importFrom } : {}),
  ...(overlay.replaces.length > 0 ? { replaces: overlay.replaces } : {}),
  ...(overlay.formerly.length > 0 ? { formerly: overlay.formerly } : {}),
  ...readyKeys(facts, overlay.slug),
  jobs,
})

/** A handWritten entry as written, with its checked jobs moved to the last key. */
const handWrittenEntry = (
  slug: string,
  catalog: CatalogSource,
  jobs: TemplateJobs | undefined
): CatalogEntry => {
  const { jobs: _written, ...rest } = catalog.handWritten[slug] ?? {}
  return { ...rest, ...readyKeys(catalog, slug), jobs }
}

// ---------------------------------------------------------------------------
// The catalogue's JSON, in the formatter's shape
// ---------------------------------------------------------------------------

const PRINT_WIDTH = 100

const isScalar = (value: unknown): boolean =>
  value === null || ['string', 'number', 'boolean'].includes(typeof value)

/**
 * JSON as `bun fmt` prints it for this repository (`printWidth` 100): objects
 * always expanded, an array of scalars on one line when it fits, one item per
 * line otherwise. Written here rather than by spawning the formatter so that
 * the generator also runs where the formatter config is absent; the unit test holds the two equal on the real
 * catalogue.
 */
export const formatCatalogJson = (value: unknown): string => {
  const render = (node: unknown, indent: string, lead: number): string => {
    if (Array.isArray(node)) {
      if (node.length === 0) return '[]'
      const inner = `${indent}  `
      if (node.every(isScalar)) {
        const flat = `[${node.map((item) => JSON.stringify(item)).join(', ')}]`
        // `lead` is the column the value starts at; one more for a trailing comma.
        if (lead + flat.length + 1 <= PRINT_WIDTH) return flat
      }
      return `[\n${node.map((item) => `${inner}${render(item, inner, inner.length)}`).join(',\n')}\n${indent}]`
    }
    if (isRecord(node)) {
      const entries = Object.entries(node)
      if (entries.length === 0) return '{}'
      const inner = `${indent}  `
      return `{\n${entries
        .map(([key, item]) => {
          const prefix = `${inner}${JSON.stringify(key)}: `
          return `${prefix}${render(item, inner, prefix.length)}`
        })
        .join(',\n')}\n${indent}}`
    }
    return JSON.stringify(node)
  }
  return `${render(value, '', 0)}\n`
}

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

/** Write `bytes` to `path` only when they differ: atomically, through a sibling temp file. */
const writeIfChanged = (path: string, bytes: Buffer): boolean => {
  if (existsSync(path) && readFileSync(path).equals(bytes)) return false
  mkdirSync(dirname(path), { recursive: true })
  const temp = `${path}.generate-templates.tmp`
  writeFileSync(temp, bytes)
  renameSync(temp, path)
  return true
}

/** Remove now-empty directories under `dir`, deepest first, keeping `dir` itself. */
const pruneEmptyDirectories = (dir: string): void => {
  readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .forEach((entry) => {
      const child = join(dir, entry.name)
      pruneEmptyDirectories(child)
      if (readdirSync(child).length === 0) rmdirSync(child)
    })
}

/** What a run did, repo-relative paths. */
export interface GenerateTemplatesReport {
  readonly written: readonly string[]
  readonly deleted: readonly string[]
  readonly unchanged: number
  readonly overlays: readonly string[]
}

export interface GenerateTemplatesOptions {
  readonly root?: string
  /** The import vocabulary to check `importFrom` against (default: the engine's). */
  readonly vocabulary?: ImportVocabulary
}

/** Read, validate, compose and write. Throws {@link TemplateSourcesError} on a refused source. */
export const generateTemplates = async (
  options: GenerateTemplatesOptions = {}
): Promise<GenerateTemplatesReport> => {
  const root = options.root ?? ROOT
  const catalog = readCatalog(root)
  const overlays = overlaySlugs(root).map((slug) => readOverlay(root, slug))
  validate(root, catalog, overlays, options.vocabulary ?? (await engineVocabulary()))
  const vendors = readVendors(root)
  const jobs = checkAllJobs(catalog, overlays, vendors)
  await checkManifests(root, overlays, vendors)

  const composed = overlays.map((overlay) => [overlay, composeOverlay(root, overlay)] as const)
  const trees = new Map(composed.map(([overlay, files]) => [overlay.slug, files] as const))
  const problem = readyProblem(catalog, jobs, (slug, path) => {
    const files = trees.get(slug)
    if (files !== undefined) return files.get(path)?.toString('utf8')
    const file = join(root, TEMPLATES_DIR, slug, path)
    return existsSync(file) ? readFileSync(file, 'utf8') : undefined
  })
  if (problem !== undefined) refuse(`catalog.yaml ${problem}.`)
  const writes = composed.flatMap(([overlay, files]) =>
    [...files].map(([path, bytes]) => [`${TEMPLATES_DIR}/${overlay.slug}/${path}`, bytes] as const)
  )
  const byOverlay = new Map(overlays.map((overlay) => [overlay.slug, overlay] as const))
  const catalogJson = formatCatalogJson(
    Object.fromEntries(
      catalog.order.map((slug) => {
        const overlay = byOverlay.get(slug)
        return [
          slug,
          overlay === undefined
            ? handWrittenEntry(slug, catalog, jobs.get(slug))
            : catalogEntry(overlay, catalog, jobs.get(slug)),
        ]
      })
    )
  )
  const allWrites = [...writes, [CATALOG_FILE, Buffer.from(catalogJson)] as const]
  const written = allWrites
    .filter(([path, bytes]) => writeIfChanged(join(root, path), bytes))
    .map(([path]) => path)

  const deleted = composed.flatMap(([overlay, files]) => {
    const outDir = join(root, TEMPLATES_DIR, overlay.slug)
    const stale = walk(outDir).filter((path) => !files.has(path) && !isPreservedOutput(path))
    stale.forEach((path) => rmSync(join(outDir, path)))
    pruneEmptyDirectories(outDir)
    return stale.map((path) => `${TEMPLATES_DIR}/${overlay.slug}/${path}`)
  })

  return {
    written,
    deleted,
    unchanged: allWrites.length - written.length,
    overlays: overlays.map((overlay) => overlay.slug),
  }
}

/**
 * One Generated Assets Drift row per file this generator owns: every file on
 * disk under an overlay's output directory except the design records, then
 * `catalog.json`. Read from the directory listing only, so the gate lists its
 * rows without loading the engine.
 */
export const templateGeneratedAssets = (
  root: string = ROOT
): readonly { readonly file: string; readonly generator: string; readonly fixCommand: string }[] =>
  [
    ...overlaySlugs(root).flatMap((slug) =>
      walk(join(root, TEMPLATES_DIR, slug))
        .filter((path) => !isPreservedOutput(path))
        .map((path) => `${TEMPLATES_DIR}/${slug}/${path}`)
    ),
    CATALOG_FILE,
  ].map((file) => ({ file, generator: TEMPLATES_GENERATOR, fixCommand: TEMPLATES_FIX }))

if (import.meta.main) {
  try {
    const report = await generateTemplates()
    console.log(
      `Templates: ${report.overlays.length} overlay(s), ${report.written.length} written, ` +
        `${report.deleted.length} deleted, ${report.unchanged} unchanged.`
    )
    report.written.forEach((path) => console.log(`  wrote   ${path}`))
    report.deleted.forEach((path) => console.log(`  deleted ${path}`))
  } catch (error) {
    if (error instanceof TemplateSourcesError) {
      printStderr(`generate-templates: ${error.message}`)
      process.exit(1)
    }
    throw error
  }
}
