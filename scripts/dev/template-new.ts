#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `bun run template:new <job-slug>` — lay out what a new template needs before any research
 * starts, and print what is still to do, in order.
 *
 * A template is named for the JOB it does (`crm`, `inventory`), and its study covers the
 * three to five tools people do that job with today. The method is
 * `docs/user-stories/template-apps/README.md`.
 *
 *     bun run template:new crm --tools tool-a,tool-b,tool-c --archetype tables-base \
 *       --category crm --out <notes folder> --dry-run
 *
 * It CREATES, under `<out>/<job-slug>/`:
 *   - `study.md`, the empty skeleton of a category study, §0 Provenance stamped "not started";
 *   - `coverage.md`, a DRAFT coverage record (`<!-- coverage:draft -->`): the tools, the
 *     other tables empty, the figures recomputed over no row. `bun run coverage:figures
 *     <out> --check` accepts it as laid.
 *
 * A file that is already there is left alone and named: only the missing one is added, so a
 * category whose study was written first still gets its record.
 *
 * Both are WORKING NOTES, no part of the change: they sit in a folder of yours outside any
 * checkout of this repository. So `--out` is required, has no default, and is refused inside
 * one, a worktree included.
 *
 * It does NOT create, and prints as pending steps instead: an import adapter, `stories.md`
 * (`bun run progress --strict` refuses a story file with no story), the overlay (a directory
 * with no `order` row makes `bun run build:templates` refuse) and the `catalog.yaml` row
 * (which would build and ship a template that does not exist).
 *
 * A slug that is already in the catalogue is a note, not a refusal: a template that was
 * built before the method needs its category study too.
 *
 * Exit codes: 0 laid out (or planned, with --dry-run), 1 refused, 2 bad arguments.
 */

import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { COVERAGE_DRAFT_MARKER } from '../lib/coverage-record'
import { REPO_ROOT } from '../lib/drift/walk'
import { catalogueSlugs, UPCOMING_TEMPLATES_FILE } from '../lib/template-names'
import {
  CATALOG_PATH,
  TEMPLATE_APPS_DIR,
  TEMPLATE_CATALOGUE,
  TEMPLATE_SPECS_DIR,
  TEMPLATES_ROOT,
} from '../lib/template-root'
import {
  TEMPLATE_VENDORS_FILE,
  parseTemplateVendors,
  vendorInSlug,
  type TemplateVendor,
} from '../lib/template-vendors'
import {
  renderCoverageDraft,
  renderOverlayPreview,
  renderStudy,
  type ScaffoldTool,
} from './template-new-content'

/** The archetypes a template starts from (the generator also knows `none`). */
export const SCAFFOLD_ARCHETYPES = ['tables-base', 'forms', 'automations'] as const
export type ScaffoldArchetype = (typeof SCAFFOLD_ARCHETYPES)[number]

const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const OVERLAYS_DIR = 'scripts/build/template-sources/overlays'

/** How many tools a category study covers. */
const TOOL_COUNT = { min: 3, max: 5 } as const

export const USAGE =
  'Usage: bun run template:new <job-slug> --tools <key,key,key> ' +
  `--archetype <${SCAFFOLD_ARCHETYPES.join('|')}> --category <category> ` +
  '--out <notes folder, outside this repository> [--dry-run]'

export interface ScaffoldOptions {
  readonly slug: string
  /** The studied tools' import names, in the order the record keeps. */
  readonly tools: readonly string[]
  readonly archetype: ScaffoldArchetype
  readonly category: string
  /** The directory the category folder goes in, as typed. */
  readonly out: string
  readonly dryRun: boolean
}

const VALUE_FLAGS = new Set(['--tools', '--archetype', '--category', '--out'])

/** argv (after the script) to options, or the reason it cannot be. Pure. */
export const parseScaffoldArgs = (
  argv: readonly string[]
): { readonly options: ScaffoldOptions } | { readonly error: string } => {
  const flags = new Map<string, string>()
  const positional: string[] = []
  let dryRun = false
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? ''
    if (arg === '--dry-run') dryRun = true
    else if (VALUE_FLAGS.has(arg)) {
      const value = argv[index + 1]
      if (value === undefined || value.startsWith('--')) return { error: `${arg} needs a value` }
      flags.set(arg.slice(2), value)
      index += 1
    } else if (arg.startsWith('--')) return { error: `unknown flag ${arg}` }
    else positional.push(arg)
  }
  const [slug, ...extra] = positional
  if (slug === undefined) return { error: 'the job slug is missing' }
  if (extra.length > 0) return { error: `one slug only, got ${positional.join(', ')}` }
  if (!KEBAB.test(slug)) return { error: `the slug \`${slug}\` is not kebab-case` }
  const tools = (flags.get('tools') ?? '').split(',').map((key) => key.trim())
  const malformed = tools.find((key) => !KEBAB.test(key))
  if (malformed !== undefined) {
    return { error: `--tools takes comma-separated import names, \`${malformed}\` is not one` }
  }
  if (new Set(tools).size !== tools.length) return { error: '--tools names a tool twice' }
  if (tools.length < TOOL_COUNT.min || tools.length > TOOL_COUNT.max) {
    return {
      error: `--tools names ${tools.length}, a category study covers ${TOOL_COUNT.min} to ${TOOL_COUNT.max}`,
    }
  }
  const archetype = SCAFFOLD_ARCHETYPES.find((name) => name === flags.get('archetype'))
  if (archetype === undefined) {
    return { error: `--archetype must be one of ${SCAFFOLD_ARCHETYPES.join(', ')}` }
  }
  const category = flags.get('category') ?? ''
  if (!KEBAB.test(category)) return { error: '--category is required, one kebab-case word' }
  const out = flags.get('out')?.trim() ?? ''
  if (out === '') {
    return {
      error:
        '--out is required: the study and the record are your working notes, in a folder outside this repository',
    }
  }
  return { options: { slug, tools, archetype, category, out, dryRun } }
}

/** What the generated catalogue says of a template, as far as the plan reads it. */
export interface CatalogueEntry {
  readonly category?: string
  readonly importFrom?: readonly string[]
  readonly replaces?: readonly string[]
}

/** What the plan reads from the tree, injected so the planner stays pure. */
export interface ScaffoldContext {
  /** `YYYY-MM-DD`. */
  readonly today: string
  /** `catalog.yaml` `order`. */
  readonly catalogue: readonly string[]
  /** The generated `catalog.json`. */
  readonly entries: Readonly<Record<string, CatalogueEntry>>
  readonly vendors: readonly TemplateVendor[]
  /** Every `--from` name `sovrium import` reads. */
  readonly importTools: readonly string[]
  /** The needs a template can answer (`jobs.need`). */
  readonly needs: readonly string[]
  /** `--out` as an absolute path. */
  readonly outDir: string
  /** The engine checkout `--out` falls in, or `undefined`. */
  readonly engineTree: string | undefined
  /** Whether an absolute path exists. */
  readonly exists: (path: string) => boolean
}

export interface PlannedFile {
  /** Absolute. */
  readonly path: string
  readonly content: string
}

export interface PendingStep {
  readonly title: string
  readonly owner: string
  readonly detail: readonly string[]
}

export interface ScaffoldPlan {
  /** The files to create: those that are not there yet. */
  readonly files: readonly PlannedFile[]
  /** The files already there, left as they are; absolute. */
  readonly kept: readonly string[]
  /** Any refusal means nothing is written. */
  readonly refusals: readonly string[]
  readonly notes: readonly string[]
  readonly pending: readonly PendingStep[]
}

const planNotes = (options: ScaffoldOptions, context: ScaffoldContext): readonly string[] => {
  const { slug, tools, category } = options
  const entries = Object.entries(context.entries)
  const categories = [...new Set(entries.flatMap(([, entry]) => entry.category ?? []))].toSorted()
  return [
    ...(context.catalogue.includes(slug)
      ? [
          `\`${slug}\` is already in ${TEMPLATE_CATALOGUE}: this lays the study of a template that exists`,
        ]
      : []),
    ...entries
      .filter(([, entry]) => entry.replaces?.includes(slug))
      .map(
        ([owner]) =>
          `\`${slug}\` is a retired name in \`replaces\` of \`${owner}\`: it leaves that list when the template ships`
      ),
    ...entries
      .filter(([owner]) => owner !== slug)
      .flatMap(([owner, entry]) =>
        tools
          .filter((key) => entry.importFrom?.includes(key))
          .map(
            (key) =>
              `\`${key}\` lands in \`${owner}\` by default today: a tool has one default template`
          )
      ),
    ...(categories.includes(category)
      ? []
      : [`\`${category}\` is a new gallery category (today: ${categories.join(', ')})`]),
  ]
}

const adapterStep = (tool: ScaffoldTool): PendingStep => ({
  title: tool.imported
    ? `Import adapter: \`sovrium import --from ${tool.key}\` exists`
    : `Import adapter: MISSING, \`sovrium import\` does not read \`${tool.key}\``,
  owner: 'product-specs-architect (stories, specs), then spec-implementer',
  detail: tool.imported
    ? ['no adapter work is owed']
    : [
        'its Import cell in the coverage record reads `no` until it lands',
        `the tool joins IMPORT_SOURCE_TOOLS, its capture under scripts/baselines/import-sources/${tool.key}/, ` +
          `${TEMPLATE_VENDORS_FILE}, and REQUIRED_TOOLS / IMPORT_VENDORS (repo-toolchain-architect)`,
      ],
})

const planPending = (
  options: ScaffoldOptions,
  context: ScaffoldContext,
  tools: readonly ScaffoldTool[],
  [study, record]: readonly string[]
): readonly PendingStep[] => {
  const { slug } = options
  return [
    {
      title: `Study: ${study}`,
      owner: 'product-surface-pilot (scout)',
      detail: [
        'public sources only, never signed in; complete when §0 to §13 exist, §2 holds five screens, ' +
          '§9 five problems, and §11 covers every tool an import reads',
      ],
    },
    {
      title: `Coverage record: ${record}`,
      owner: 'product-specs-architect',
      detail: [
        `freeze the inventory, remove \`${COVERAGE_DRAFT_MARKER}\`, then grade`,
        '`bun run coverage:figures <the record> --check` refuses nothing',
      ],
    },
    {
      title: 'Go or no-go',
      owner: 'the router reports, the maintainer answers',
      detail: ['nothing below starts before the written answer'],
    },
    ...tools.map(adapterStep),
    {
      title: `Stories and specs: ${TEMPLATE_APPS_DIR}/${slug}/stories.md, ${TEMPLATE_SPECS_DIR}/${slug}/`,
      owner: 'product-specs-architect',
      detail: [
        `US-TEMPLATE-${slug.toUpperCase()}-001 (the storyline), one story per core job, then one per area beyond them`,
        `add \`${slug}\` to ${UPCOMING_TEMPLATES_FILE} in the same commit: specified, not built yet`,
        'not laid here: `bun run progress --strict` refuses a story file with no story, and a story with no criteria',
      ],
    },
    {
      title: `Overlay build: ${OVERLAYS_DIR}/${slug}/`,
      owner: 'product-surface-pilot',
      detail: [
        'overlay.yaml (below; `importFrom` holds a tool only once its adapter ships), template.yaml, tree/',
        ...renderOverlayPreview({
          ...options,
          importFrom: tools.filter((tool) => tool.imported).map((tool) => tool.key),
          needs: context.needs,
        })
          .split('\n')
          .map((line) => `    ${line}`),
      ],
    },
    {
      title: `Catalogue row: \`${slug}\` in ${TEMPLATE_CATALOGUE} order`,
      owner: 'product-surface-pilot',
      detail: [
        `take \`${slug}\` out of ${UPCOMING_TEMPLATES_FILE} in the same commit`,
        'then `bun run build:templates` and `bun run build:template-design-records`; ' +
          `add \`${slug}\` to ${TEMPLATES_ROOT}/README.md and to LAYER_CHILDREN.templates in eslint/layout.ts (repo-toolchain-architect)`,
      ],
    },
    {
      title: 'Ready-to-use bar',
      owner: 'product-surface-pilot',
      detail: ['a realistic import, the ten requests, the unassisted trials: then the ready mark'],
    },
    {
      title: `Demo deploy: ${slug}.demo.sovrium.com`,
      owner: 'the maintainer (the demos are redeployed when they move to the next release)',
      detail: ['after a release carries the template'],
    },
  ]
}

/** The plan: files to create, refusals, notes and the ordered pending steps. Pure. */
export const planScaffold = (options: ScaffoldOptions, context: ScaffoldContext): ScaffoldPlan => {
  const { slug } = options
  const tools: readonly ScaffoldTool[] = options.tools.map((key) => ({
    key,
    name: context.vendors.find((vendor) => vendor.importTools.includes(key))?.name ?? key,
    imported: context.importTools.includes(key),
  }))
  const content = { slug, tools, today: context.today }
  const laid: readonly PlannedFile[] = [
    { path: join(context.outDir, slug, 'study.md'), content: renderStudy(content) },
    { path: join(context.outDir, slug, 'coverage.md'), content: renderCoverageDraft(content) },
  ]
  const vendor = vendorInSlug(slug, context.vendors)
  const refusals = [
    ...(vendor === undefined
      ? []
      : [`\`${slug}\` is named after ${vendor}: name the template for the job it does`]),
    ...(slug.split('-').includes('alternative')
      ? [`\`${slug}\` says what the template replaces: name it for the job it does`]
      : []),
    ...(context.engineTree === undefined
      ? []
      : [
          `--out is inside a checkout of this repository (${context.engineTree}): the study and the record are working notes, kept outside it`,
        ]),
  ]
  return {
    files: laid.filter((file) => !context.exists(file.path)),
    kept: laid.map((file) => file.path).filter(context.exists),
    refusals,
    notes: planNotes(options, context),
    pending: planPending(
      options,
      context,
      tools,
      laid.map((file) => file.path)
    ),
  }
}

/** The plan as the terminal prints it. Pure. */
export const renderReport = (plan: ScaffoldPlan, options: ScaffoldOptions): string => {
  if (plan.refusals.length > 0) {
    return [
      `template:new ${options.slug}: refused, nothing written.`,
      ...plan.refusals.map((refusal) => `  - ${refusal}`),
    ].join('\n')
  }
  const verb = options.dryRun ? 'would create' : 'created'
  return [
    `template:new ${options.slug} (${options.tools.join(', ')}; ${options.archetype}, ${options.category})${options.dryRun ? ' — dry run, nothing written' : ''}`,
    '',
    ...plan.files.map((file) => `  ${verb}  ${file.path}`),
    ...plan.kept.map((path) => `  left alone  ${path} (already there, not read, not changed)`),
    ...plan.notes.map((note) => `  note    ${note}`),
    '',
    'Pending, in order:',
    ...plan.pending.flatMap((step, index) => [
      `  ${index + 1}. ${step.title}`,
      `     owner: ${step.owner}`,
      ...step.detail.map((line) => `     ${line}`),
    ]),
  ].join('\n')
}

/** The filesystem side, injected by the test. */
export interface ScaffoldIo {
  /** The context for a typed `--out`. */
  readonly contextFor: (out: string) => ScaffoldContext
  /** Create the file, refusing one that exists (`wx`). */
  readonly create: (path: string, content: string) => void
  readonly print: (text: string) => void
}

/** Parse, plan, write unless refused or dry, print. Returns the exit code. */
export const runTemplateNew = (argv: readonly string[], io: ScaffoldIo): number => {
  const parsed = parseScaffoldArgs(argv)
  if ('error' in parsed) {
    io.print(`template:new: ${parsed.error}\n${USAGE}`)
    return 2
  }
  const { options } = parsed
  const plan = planScaffold(options, io.contextFor(options.out))
  if (plan.refusals.length === 0 && !options.dryRun) {
    plan.files.forEach((file) => io.create(file.path, file.content))
  }
  io.print(renderReport(plan, options))
  return plan.refusals.length > 0 ? 1 : 0
}

// =============================================================================
// The tree
// =============================================================================

/** A path with its links resolved, as far as it exists. */
const realpathOf = (path: string): string => {
  if (existsSync(path)) return realpathSync(path)
  const parent = dirname(path)
  return parent === path ? path : join(realpathOf(parent), basename(path))
}

/**
 * The engine checkout a path falls in, or `undefined`. A checkout is recognised by the
 * generated template catalogue at its root, so every worktree counts, not only this one,
 * and a path reached through a symbolic link is judged where it lands.
 */
export const engineTreeOf = (path: string): string | undefined => {
  const search = (directory: string): string | undefined => {
    if (existsSync(join(directory, CATALOG_PATH))) return directory
    const parent = dirname(directory)
    return parent === directory ? undefined : search(parent)
  }
  return search(realpathOf(resolve(path)))
}

const readTree = async (root: string): Promise<(out: string) => ScaffoldContext> => {
  const { IMPORT_SOURCE_TOOLS } = await import('@/domain/models/import/import-source')
  const { TEMPLATE_NEEDS } = await import('@/cli/commands/templates-needs')
  const read = (path: string): string => readFileSync(join(root, path), 'utf8')
  const tree = {
    today: new Date().toISOString().slice(0, 10),
    catalogue: catalogueSlugs(root),
    entries: JSON.parse(read(CATALOG_PATH)) as ScaffoldContext['entries'],
    vendors: parseTemplateVendors(read(TEMPLATE_VENDORS_FILE)).vendors,
    importTools: IMPORT_SOURCE_TOOLS,
    needs: TEMPLATE_NEEDS,
    exists: existsSync,
  }
  return (out) => ({
    ...tree,
    outDir: resolve(root, out),
    engineTree: engineTreeOf(resolve(root, out)),
  })
}

if (import.meta.main) {
  const contextFor = await readTree(REPO_ROOT)
  const code = runTemplateNew(process.argv.slice(2), {
    contextFor,
    create: (path, content) => {
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, content, { flag: 'wx' })
    },
    print: (text) => console.log(text),
  })
  process.exit(code)
}
