/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `bun run library:coverage [-- --json]` — what the templates never use.
 *
 * ─── WHAT IT MEASURES ───────────────────────────────────────────────────────
 *
 * For every template under `src/templates/<slug>/` (a directory holding a root
 * file: `app.yaml`, any `app.<variant>.yaml` beside it, or an `app.ts`), six
 * vocabularies are compared against what the templates actually write, and each
 * entry nobody uses is listed:
 *
 * 1. Component types — the literals of `ComponentTypeSchema`. Used when an
 *    object under the app's page/component trees carries `type: <name>`.
 * 2. Library blocks — the `block` entries of the shipped catalogue. Used when a
 *    template file carries the provenance line `sovrium library add` writes
 *    (`sovrium-library: block/<slug>@<version>`). That stamp is authoritative; a
 *    `component: <slug>` placement is reported beside it, as a weaker signal.
 * 3. Library connections — used by the stamp `sovrium-library: connection/<slug>@`.
 * 4. Library recipes — used by the stamp `sovrium-library: recipe/<slug>@`.
 * 5. Automation triggers — the `type` literals of `TriggerSchema`. Used by an
 *    automation's `trigger.type`.
 * 6. Automation actions — the `type` literals of `ActionSchema` (the families)
 *    and each `type` + `operator` pair. Used by any step under an automation's
 *    `actions`, nested branches and loops included.
 *
 * Every vocabulary is DERIVED from code — the schema ASTs and the library
 * catalogue — never from a hand-kept list, so a new type or entry appears here
 * as unused the day it ships.
 *
 * Structural usage (1, 5, 6, block placement) is read from each template's
 * RESOLVED config graphs, one per root file, loaded with the same loader
 * `sovrium start` uses, so a `$ref`-split file counts exactly where it is mounted. Stamps are comments,
 * which a parse drops, so they are read from the raw text of every `.yaml`,
 * `.yml` and `.ts` file of the template — `seed/`, `public/` and `node_modules/`
 * excepted, as data rather than config. A config file the graph never reaches
 * is listed at the end: its contents are invisible to the structural half.
 *
 * ─── WHY IT IS REPORT-ONLY ──────────────────────────────────────────────────
 *
 * Coverage of the library by the templates is a goal, not an invariant: a
 * template exists to teach one app well, and a gate that failed on an unused
 * component type would push templates to use things for the number's sake. So
 * the script exits 0 whatever it finds, and no part of `bun run quality` or any
 * CI job runs it.
 *
 * ─── HOW TO RUN IT ──────────────────────────────────────────────────────────
 *
 *   bun run library:coverage            # sections, one per vocabulary
 *   bun run library:coverage -- --json  # the same data, machine-readable
 *
 * The `package.json` script is its only registry (it is what Knip reads as the
 * entry); nothing else calls it.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { ActionSchema } from '@/domain/models/app/automations/actions/action-union'
import { TriggerSchema } from '@/domain/models/app/automations/trigger/trigger'
import { astOf } from '@/domain/models/app/design/type-introspection'
import { ComponentTypeSchema } from '@/domain/models/app/pages/components/component-types/component-type-union'
import { loadSchemaGraphFromFile } from '@/infrastructure/config'
import { inflect, printDocument } from '@/infrastructure/logging/cli-output'
import { loadCatalogue } from '@/library/manifest/catalogue'
import { TEMPLATE_ROOT_FILE, templatesRootAbsolute } from '../lib/template-root'
import type { SchemaNode } from '@/domain/models/app/design/type-introspection'
import type { CliBlock } from '@/infrastructure/logging/cli-output'

const REPO_ROOT = join(import.meta.dir, '..', '..')
const TEMPLATES_DIR = templatesRootAbsolute()

/** Directories of a template that hold data or assets, never config. */
const NON_CONFIG_DIRS: ReadonlySet<string> = new Set(['seed', 'public', 'node_modules'])

/**
 * Top-level app keys whose subtrees never hold component nodes. Walked past so
 * a field `type: text` or a trigger `type: form` is not read as a component.
 */
const NON_COMPONENT_KEYS: ReadonlySet<string> = new Set([
  'tables',
  'automations',
  'forms',
  'connections',
  'auth',
  'design',
  'agents',
])

// =============================================================================
// Vocabularies (derived)
// =============================================================================

/** Every struct a union reaches, `Suspend` links expanded. */
const unionMembers = (node: SchemaNode | undefined): readonly SchemaNode[] => {
  if (node === undefined) return []
  if (node._tag === 'Union') return (node.types ?? []).flatMap(unionMembers)
  if (node._tag === 'Suspend') {
    const { thunk } = node as { readonly thunk?: () => SchemaNode }
    return thunk === undefined ? [] : unionMembers(thunk())
  }
  return [node]
}

/** The string literals a node accepts — one for a `Literal`, several for a union of them. */
const literalsOf = (node: SchemaNode | undefined): readonly string[] =>
  unionMembers(node).flatMap((member) => {
    const { literal } = member as { readonly literal?: unknown }
    return typeof literal === 'string' ? [literal] : []
  })

/** The literals of one property of a struct node. */
const propertyLiterals = (node: SchemaNode, key: string): readonly string[] =>
  literalsOf(
    node.propertySignatures?.find((property) => String(property.name) === key)?.type as
      SchemaNode | undefined
  )

const sortedUnique = (values: readonly string[]): readonly string[] =>
  [...new Set(values)].sort((a, b) => a.localeCompare(b))

const componentTypeVocabulary = (): readonly string[] =>
  sortedUnique(literalsOf(astOf(ComponentTypeSchema)))

const triggerVocabulary = (): readonly string[] =>
  sortedUnique(unionMembers(astOf(TriggerSchema)).flatMap((node) => propertyLiterals(node, 'type')))

const actionVocabulary = (): {
  readonly families: readonly string[]
  readonly operations: readonly string[]
} => {
  const members = unionMembers(astOf(ActionSchema))
  const operations = members.flatMap((node) => {
    const types = propertyLiterals(node, 'type')
    const operators = propertyLiterals(node, 'operator')
    return types.flatMap((type) =>
      operators.length === 0 ? [type] : operators.map((operator) => `${type}.${operator}`)
    )
  })
  return {
    families: sortedUnique(members.flatMap((node) => propertyLiterals(node, 'type'))),
    operations: sortedUnique(operations),
  }
}

// =============================================================================
// Template usage
// =============================================================================

interface TemplateUsage {
  readonly slug: string
  readonly componentTypes: ReadonlySet<string>
  readonly placements: ReadonlySet<string>
  readonly triggers: ReadonlySet<string>
  readonly families: ReadonlySet<string>
  readonly operations: ReadonlySet<string>
  readonly stamps: ReadonlySet<string>
  readonly unreachedFiles: readonly string[]
  readonly loadError?: string
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

/** Every object anywhere under `value`, `value` itself included. */
const objectsUnder = (value: unknown): readonly Readonly<Record<string, unknown>>[] => {
  if (Array.isArray(value)) return value.flatMap(objectsUnder)
  if (!isRecord(value)) return []
  return [value, ...Object.values(value).flatMap(objectsUnder)]
}

const stringAt = (record: Readonly<Record<string, unknown>>, key: string): string | undefined => {
  const value = record[key]
  return typeof value === 'string' ? value : undefined
}

/** Every `.yaml`/`.yml`/`.ts` file of a template, data and asset directories excepted. */
const configFilesOf = (dir: string): readonly string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return NON_CONFIG_DIRS.has(name) ? [] : configFilesOf(path)
    return /\.(ya?ml|ts)$/.test(name) ? [path] : []
  })

const STAMP_PATTERN = /sovrium-library:\s*((?:block|connection|recipe)\/[a-z0-9-]+)@/g

const stampsIn = (files: readonly string[]): readonly string[] =>
  files.flatMap((file) =>
    [...readFileSync(file, 'utf8').matchAll(STAMP_PATTERN)].flatMap((match) =>
      match[1] === undefined ? [] : [match[1]]
    )
  )

const structuralUsage = (config: unknown) => {
  const app = isRecord(config) ? config : {}
  const componentTrees = Object.entries(app)
    .filter(([key]) => !NON_COMPONENT_KEYS.has(key))
    .map(([, value]) => value)
  const componentNodes = componentTrees.flatMap(objectsUnder)
  const automations = Array.isArray(app['automations']) ? app['automations'] : []
  const steps = automations.flatMap((automation) =>
    isRecord(automation) ? objectsUnder(automation['actions']) : []
  )
  const triggers = automations.flatMap((automation) =>
    isRecord(automation) && isRecord(automation['trigger'])
      ? [stringAt(automation['trigger'], 'type')]
      : []
  )
  const stepPairs = steps.flatMap((step) => {
    const type = stringAt(step, 'type')
    if (type === undefined) return []
    const operator = stringAt(step, 'operator')
    return [{ type, operation: operator === undefined ? type : `${type}.${operator}` }]
  })
  return {
    componentTypes: componentNodes.flatMap((node) => stringAt(node, 'type') ?? []),
    // A placement anywhere in the app counts, forms and tables included.
    placements: objectsUnder(app).flatMap((node) => stringAt(node, 'component') ?? []),
    triggers: triggers.flatMap((type) => type ?? []),
    families: stepPairs.map((pair) => pair.type),
    operations: stepPairs.map((pair) => pair.operation),
  }
}

type Structural = ReturnType<typeof structuralUsage>

const EMPTY_STRUCTURAL: Structural = {
  componentTypes: [],
  placements: [],
  triggers: [],
  families: [],
  operations: [],
}

const mergeStructural = (parts: readonly Structural[]): Structural => ({
  componentTypes: parts.flatMap((part) => part.componentTypes),
  placements: parts.flatMap((part) => part.placements),
  triggers: parts.flatMap((part) => part.triggers),
  families: parts.flatMap((part) => part.families),
  operations: parts.flatMap((part) => part.operations),
})

/** The root files a template ships, each the top of a config graph of its own. */
const rootFilesOf = (dir: string): readonly string[] =>
  readdirSync(dir)
    .filter((name) => TEMPLATE_ROOT_FILE.test(name) || name === 'app.ts')
    .map((name) => join(dir, name))

/**
 * What one template uses, its unreached config files included. `undefined` for
 * a directory with no root file.
 * @public
 */
export const templateUsage = async (
  slug: string,
  templatesDir: string = TEMPLATES_DIR
): Promise<TemplateUsage | undefined> => {
  const dir = join(templatesDir, slug)
  const roots = rootFilesOf(dir)
  if (roots.length === 0) return undefined

  const loaded = await Promise.all(
    roots.map(async (root) => {
      try {
        const graph = await loadSchemaGraphFromFile(root)
        return { structural: structuralUsage(graph.config), files: graph.files }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        return {
          structural: EMPTY_STRUCTURAL,
          files: [] as readonly string[],
          error: `${relative(REPO_ROOT, root)}: ${message}`,
        }
      }
    })
  )
  const structural = mergeStructural(loaded.map((part) => part.structural))
  const reached = new Set(loaded.flatMap((part) => part.files))
  const files = configFilesOf(dir)
  const errors = loaded.flatMap((part) => ('error' in part ? [part.error] : []))

  return {
    slug,
    componentTypes: new Set(structural.componentTypes),
    placements: new Set(structural.placements),
    triggers: new Set(structural.triggers),
    families: new Set(structural.families),
    operations: new Set(structural.operations),
    stamps: new Set(stampsIn(files)),
    unreachedFiles: files
      .filter((file) => !reached.has(file) && file.includes(`${dir}/config/`))
      .map((file) => relative(REPO_ROOT, file)),
    ...(errors.length > 0 ? { loadError: errors.join('; ') } : {}),
  }
}

// =============================================================================
// Report
// =============================================================================

interface CategoryReport {
  readonly id: string
  readonly title: string
  readonly total: number
  readonly used: number
  readonly unused: readonly string[]
  /** Per used entry, the templates that use it. */
  readonly usedBy: Readonly<Record<string, readonly string[]>>
  readonly note?: string
}

const categoryReport = (
  id: string,
  title: string,
  vocabulary: readonly string[],
  usages: readonly TemplateUsage[],
  usedIn: (usage: TemplateUsage) => ReadonlySet<string>,
  note?: string
): CategoryReport => {
  const usedBy = Object.fromEntries(
    vocabulary.flatMap((entry) => {
      const templates = usages.filter((usage) => usedIn(usage).has(entry)).map((u) => u.slug)
      return templates.length === 0 ? [] : [[entry, templates] as const]
    })
  )
  const unused = vocabulary.filter((entry) => usedBy[entry] === undefined)
  return {
    id,
    title,
    total: vocabulary.length,
    used: vocabulary.length - unused.length,
    unused,
    usedBy,
    ...(note === undefined ? {} : { note }),
  }
}

/** Library ids a template stamped, narrowed to one kind and stripped to the slug. */
const stampedSlugs = (usage: TemplateUsage, kind: string): ReadonlySet<string> =>
  new Set(
    [...usage.stamps]
      .filter((id) => id.startsWith(`${kind}/`))
      .map((id) => id.slice(kind.length + 1))
  )

const buildReport = async () => {
  const slugs = readdirSync(TEMPLATES_DIR)
    .filter((name) => statSync(join(TEMPLATES_DIR, name)).isDirectory())
    .sort((a, b) => a.localeCompare(b))
  const usages = (await Promise.all(slugs.map((slug) => templateUsage(slug)))).flatMap((usage) =>
    usage === undefined ? [] : [usage]
  )
  const catalogue = await loadCatalogue()
  const slugsOfKind = (kind: string): readonly string[] =>
    sortedUnique(catalogue.filter((entry) => entry.kind === kind).map((entry) => entry.slug))
  const blocks = slugsOfKind('block')
  const actions = actionVocabulary()

  const blockPlacements = categoryReport(
    'block-placements',
    'Library blocks, by component placement (weaker signal)',
    blocks,
    usages,
    (usage) => usage.placements
  )

  const categories: readonly CategoryReport[] = [
    categoryReport(
      'component-types',
      'Component types',
      componentTypeVocabulary(),
      usages,
      (usage) => usage.componentTypes
    ),
    categoryReport(
      'blocks',
      'Library blocks, by provenance stamp',
      blocks,
      usages,
      (usage) => stampedSlugs(usage, 'block'),
      `By component placement instead: used ${blockPlacements.used} of ${blockPlacements.total}.`
    ),
    categoryReport(
      'connections',
      'Library connections, by provenance stamp',
      slugsOfKind('connection'),
      usages,
      (usage) => stampedSlugs(usage, 'connection')
    ),
    categoryReport(
      'recipes',
      'Library recipes, by provenance stamp',
      slugsOfKind('recipe'),
      usages,
      (usage) => stampedSlugs(usage, 'recipe')
    ),
    categoryReport(
      'triggers',
      'Automation triggers',
      triggerVocabulary(),
      usages,
      (usage) => usage.triggers
    ),
    categoryReport(
      'action-families',
      'Automation action families (type)',
      actions.families,
      usages,
      (usage) => usage.families
    ),
    categoryReport(
      'action-operations',
      'Automation actions (type.operator)',
      actions.operations,
      usages,
      (usage) => usage.operations
    ),
  ]

  return {
    templates: usages.map((usage) => usage.slug),
    categories,
    blockPlacements,
    unreachedConfigFiles: usages.flatMap((usage) => usage.unreachedFiles),
    loadErrors: usages.flatMap((usage) => (usage.loadError === undefined ? [] : [usage.loadError])),
  }
}

type Report = Awaited<ReturnType<typeof buildReport>>

const categoryBlock = (category: CategoryReport): CliBlock => [
  { text: `${category.title}: used ${category.used} of ${category.total}` },
  ...(category.note === undefined ? [] : [{ text: category.note }]),
  ...(category.unused.length === 0
    ? [{ glyph: 'ok' as const, text: 'Every entry is used by at least one template.' }]
    : [
        {
          text: `Unused (${inflect(category.unused.length, 'entry', 'entries')}):`,
          detail: category.unused,
        },
      ]),
]

const renderText = (report: Report): CliBlock[] => [
  [
    {
      text: `Library coverage across ${inflect(report.templates.length, 'template')} (report-only, never a gate)`,
      detail: [report.templates.join(', ')],
    },
  ],
  ...report.categories.map(categoryBlock),
  ...(report.blockPlacements.used === 0
    ? []
    : [
        [
          {
            text: 'Blocks placed by name but not stamped:',
            detail: Object.keys(report.blockPlacements.usedBy).filter(
              (slug) => !(slug in (report.categories[1]?.usedBy ?? {}))
            ),
          },
        ],
      ]),
  ...(report.unreachedConfigFiles.length === 0
    ? []
    : [
        [
          {
            glyph: 'warn' as const,
            text: `${inflect(report.unreachedConfigFiles.length, 'config file')} no template graph reaches (structural usage not counted):`,
            detail: report.unreachedConfigFiles,
          },
        ],
      ]),
  ...(report.loadErrors.length === 0
    ? []
    : [
        [
          {
            glyph: 'warn' as const,
            text: `${inflect(report.loadErrors.length, 'template root')} failed to load (stamps still counted):`,
            detail: report.loadErrors,
          },
        ],
      ]),
]

if (import.meta.main) {
  const report = await buildReport()
  if (process.argv.includes('--json')) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
  } else {
    printDocument(renderText(report))
  }
  process.exit(0)
}
