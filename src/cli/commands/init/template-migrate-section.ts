/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Render the "Coming from <tool>" sections of a template that takes in a
 * tool's data, one per tool.
 *
 * The sections are read from the `migrate` block of the template's
 * `template.yaml` (one mapping, or a list with one entry per tool) and written
 * by two documents: the `PRODUCT.md` that `sovrium init` scaffolds and the
 * `README.md` of a per-template repository. One renderer serves both, so the
 * two never say different things.
 *
 * Body of a section: the steps as a numbered list in the manifest's order,
 * then the notes as a paragraph, then (when the entry names a `fetch` source) a
 * closing line naming the one-command start, `sovrium init <dir> --from
 * <fetch>`. A template with no `migrate` block renders nothing.
 */

import type { TemplateManifest, TemplateMigrate, TemplateSection } from './template-manifest'

/** One numbered step: `1. ` on its first line, three spaces on each continuation. */
const renderStep = (step: string, index: number): string => {
  const marker = `${index + 1}. `
  return step
    .replace(/\n+$/, '')
    .split('\n')
    .map((line, lineIndex) => (lineIndex === 0 ? `${marker}${line}` : `   ${line}`))
    .join('\n')
}

/** The paragraphs of the section body, in order, each without a trailing newline. */
const sectionBlocks = (migrate: TemplateMigrate): readonly string[] => [
  migrate.steps.map(renderStep).join('\n'),
  ...(migrate.notes === undefined || migrate.notes.trim() === ''
    ? []
    : [migrate.notes.replace(/\n+$/, '')]),
  ...(migrate.fetch === undefined
    ? []
    : [`To start from nothing in one command: \`sovrium init <dir> --from ${migrate.fetch}\``]),
]

/** The entries of a `migrate` block, one per tool, whichever form it was written in. */
export const migrateEntries = (migrate: TemplateManifest['migrate']): readonly TemplateMigrate[] =>
  [migrate ?? []].flat()

/**
 * The "Coming from <tool>" sections, one per tool in the manifest's order,
 * each a {@link TemplateSection} whose body is stored as every section body is
 * (no blank line at either edge, one trailing newline), so each document lays
 * them out with its own section renderer. Empty when the manifest declares no
 * `migrate` block.
 */
export const migrateSections = (
  manifest: Pick<TemplateManifest, 'migrate'>
): readonly TemplateSection[] =>
  migrateEntries(manifest.migrate).map((entry) => ({
    heading: `Coming from ${entry.tool}`,
    body: `${sectionBlocks(entry)
      .filter((block) => block !== '')
      .join('\n\n')}\n`,
  }))
