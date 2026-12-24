/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The two documents `sovrium templates` prints, rendered from the decoded
 * catalogue. Pure: no read, no write, no clock.
 *
 * Both keep the catalogue's key order, which is the gallery order, and never
 * sort it.
 */

import { isHeadlessEntry } from './templates-catalog'
import type { TemplateCatalog } from './templates-catalog'
import type { TEMPLATE_NEEDS } from './templates-needs'

/** The public Sovrium repository, whose tree holds every template the binary embeds. */
const SOVRIUM_REPOSITORY = 'https://github.com/sovrium/sovrium'

/**
 * Where a template's files can be read: its directory in the public Sovrium
 * repository, at the tag of the binary that prints it
 * (`https://github.com/sovrium/sovrium/tree/v<version>/src/templates/<slug>`).
 * The tag pins the address to the exact files this binary scaffolds, so the
 * link never shows a newer or older template than the one `init` writes.
 * `version` is what `sovrium --version` prints, without its `v`.
 */
export const templateRepositoryUrl = (slug: string, version: string): string =>
  `${SOVRIUM_REPOSITORY}/tree/v${version}/src/templates/${slug}`

/** A template's plain name and one sentence on what it does, in one language. */
export interface TemplateJobWords {
  readonly name: string
  readonly does: string
}

/**
 * What a template does for a person choosing by need: the need it answers, or
 * `null` when it is not offered by need, and its words in English and French.
 */
export interface TemplateJobsRow {
  readonly need: (typeof TEMPLATE_NEEDS)[number] | null
  readonly en: TemplateJobWords
  readonly fr: TemplateJobWords
}

/**
 * One row of the `--json` document: exactly these eleven keys, every one always
 * present. A key the catalogue entry leaves out is written as its empty value
 * (`archetype: null`, `importFrom: []`, `replaces: []`, `jobs.need: null`), so
 * a consumer never tests for a missing key.
 */
export interface TemplatesDocumentRow {
  readonly slug: string
  readonly name: string
  readonly description: string
  readonly category: string
  readonly topics: readonly string[]
  readonly headless: boolean
  readonly repository: string
  readonly archetype: string | null
  readonly importFrom: readonly string[]
  readonly replaces: readonly string[]
  readonly jobs: TemplateJobsRow
}

/** The `--json` document. `schemaVersion` moves only when a key is removed or changes meaning. */
export interface TemplatesDocument {
  readonly format: 'sovrium-templates'
  readonly schemaVersion: 1
  readonly engine: string
  readonly templates: readonly TemplatesDocumentRow[]
}

/** The `--json` document for a catalogue and the running engine version. */
export const buildTemplatesDocument = (
  catalog: TemplateCatalog,
  engine: string
): TemplatesDocument => ({
  format: 'sovrium-templates',
  schemaVersion: 1,
  engine,
  templates: Object.entries(catalog).map(([slug, entry]) => ({
    slug,
    name: entry.name,
    description: entry.description,
    category: entry.category,
    topics: entry.topics,
    headless: isHeadlessEntry(entry),
    repository: templateRepositoryUrl(slug, engine),
    archetype: entry.archetype ?? null,
    importFrom: entry.importFrom ?? [],
    replaces: entry.replaces ?? [],
    jobs: { need: entry.jobs.need ?? null, en: entry.jobs.en, fr: entry.jobs.fr },
  })),
})

/** The `--json` output: the document and a trailing newline, nothing else. */
export const renderTemplatesJson = (catalog: TemplateCatalog, engine: string): string =>
  `${JSON.stringify(buildTemplatesDocument(catalog, engine), null, 2)}\n`

/** The categories in the order the catalogue first names each. */
const categoriesInOrder = (catalog: TemplateCatalog): readonly string[] => [
  ...new Set(Object.values(catalog).map((entry) => entry.category)),
]

/**
 * The human list: one block per category, a heading then one line per
 * template — `slug — name: description`, `(headless)` after an API or MCP
 * template — and a closing line saying how to scaffold one.
 */
export const renderTemplatesText = (catalog: TemplateCatalog): string => {
  const entries = Object.entries(catalog)
  const blocks = categoriesInOrder(catalog).map((category) =>
    [
      category,
      ...entries
        .filter(([, entry]) => entry.category === category)
        .map(
          ([slug, entry]) =>
            `  ${slug} — ${entry.name}: ${entry.description}${isHeadlessEntry(entry) ? ' (headless)' : ''}`
        ),
    ].join('\n')
  )
  return [...blocks, 'Scaffold one: sovrium init <dir> --template <slug>'].join('\n\n') + '\n'
}
