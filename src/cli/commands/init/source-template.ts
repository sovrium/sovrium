/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The template `sovrium init <dir> --from <tool>:<source>` lands a tool's data
 * in: the one `--template` names, or the tool's default.
 *
 * A template can receive a tool when it has a place for what the tool brings.
 * Both halves are derived: what a tool brings is the `domains` of its fetch
 * source, what a template holds is the catalogue's `archetype`, so neither a
 * new tool nor a new template needs a list kept here. Pure: the caller prints
 * the notice or refuses, and the unit tests drive it with a fixture catalogue.
 */

import { resolveBundledTemplate } from '@/cli/commands/init/template-aliases'
import {
  templateForImportTool,
  type TemplateCatalog,
  type TemplateCatalogEntry,
} from '@/cli/commands/templates-catalog'
import type { ValueFlagReading } from '@/cli/runtime/flag-schema'
import type { ImportDomain, ImportFetchSource } from '@/domain/models/import/import-source'

/** The template an import lands in, and whether it gets a page per imported table. */
export interface SourceTemplate {
  readonly slug: string
  readonly pages: boolean
}

/** The template chosen, with the line to print about it, or why there is none. */
export type SourceTemplateChoice =
  | {
      readonly _tag: 'Chosen'
      readonly template: SourceTemplate
      readonly notice: string | undefined
    }
  | {
      readonly _tag: 'Refused'
      readonly headline: string
      readonly detail: readonly string[]
      readonly guidance: string
    }

/** The parts of a fetch source the choice reads. */
type Source = Pick<ImportFetchSource, 'tool' | 'domains'>

/** A template for one kind of data: what brings it, how it reads, and the archetypes that hold it. */
interface Place {
  readonly domain: ImportDomain
  readonly words: string
  readonly archetypes: readonly NonNullable<TemplateCatalogEntry['archetype']>[]
}

/**
 * Where each kind of data has a place; the first row a tool brings decides.
 *
 * Tables go anywhere but a template built for automations, which shows no
 * records. The starter declares no archetype, so no row holds it: it has no
 * sign-in, and a page of imported records asks for one.
 */
const PLACES: readonly Place[] = [
  { domain: 'tables', words: 'tables', archetypes: ['tables-base', 'forms', 'none'] },
  { domain: 'forms', words: 'forms and their answers', archetypes: ['forms'] },
  { domain: 'automations', words: 'automations', archetypes: ['automations'] },
]

const placeOf = (source: Source): Place | undefined =>
  PLACES.find((place) => source.domains.includes(place.domain))

const claims = (entry: TemplateCatalogEntry | undefined, source: Source): boolean =>
  entry?.importFrom?.includes(source.tool) === true

/**
 * The templates that can receive `source`, in gallery order: each one with a
 * place for what the tool brings, and any that lists the tool in `importFrom`.
 */
export const templatesReceiving = (catalog: TemplateCatalog, source: Source): readonly string[] => {
  const archetypes = placeOf(source)?.archetypes ?? []
  return Object.entries(catalog)
    .filter(
      ([, entry]) =>
        claims(entry, source) ||
        (entry.archetype !== undefined && archetypes.includes(entry.archetype))
    )
    .map(([slug]) => slug)
}

/**
 * A template built on tables gets a page per imported table. So does any other
 * the person chose for a tool it was not built for: without one she would not
 * see her data. A tool's own template already has the pages for it.
 */
const landingIn = (catalog: TemplateCatalog, source: Source, slug: string): SourceTemplate => ({
  slug,
  pages:
    catalog[slug]?.archetype === 'tables-base' ||
    (source.domains.includes('tables') && !claims(catalog[slug], source)),
})

const refused = (
  catalog: TemplateCatalog,
  source: Source,
  reason: { readonly headline: string; readonly detail: readonly string[] }
): SourceTemplateChoice => ({
  _tag: 'Refused',
  headline: reason.headline,
  detail: reason.detail,
  guidance:
    `Pass --template <name> with a template that can receive ${source.tool} data:\n` +
    `  ${templatesReceiving(catalog, source).join(', ')}`,
})

const defaultTemplate = (catalog: TemplateCatalog, source: Source): SourceTemplateChoice => {
  const slug = templateForImportTool(catalog, source.tool)
  if (slug === undefined) {
    return refused(catalog, source, {
      headline: `No template is built for ${source.tool} yet, so nothing was written.`,
      detail: [
        'Without --template, --from uses the template whose catalogue entry lists the tool.',
      ],
    })
  }
  return {
    _tag: 'Chosen',
    template: landingIn(catalog, source, slug),
    notice:
      `The ${source.tool} data goes into the ${slug} template. ` +
      'To choose another, pass --template <name>: sovrium templates lists them.',
  }
}

const namedTemplate = (
  catalog: TemplateCatalog,
  source: Source,
  name: string
): SourceTemplateChoice => {
  const bundled = resolveBundledTemplate(catalog, name)
  if (bundled === undefined) {
    return refused(catalog, source, {
      headline: `No bundled template is named "${name}", so nothing was written.`,
      detail: [
        'Beside --from, --template takes the name of a bundled template, never a GitHub repository.',
      ],
    })
  }
  const { slug, notice } = bundled
  if (templatesReceiving(catalog, source).includes(slug)) {
    return { _tag: 'Chosen', template: landingIn(catalog, source, slug), notice }
  }
  const shown = name === slug ? slug : `${name} (now ${slug})`
  return refused(catalog, source, {
    headline: `The ${shown} template has no place for ${source.tool} data, so nothing was written.`,
    detail: [
      `${source.tool} brings ${placeOf(source)?.words ?? 'data'}, and this template is not built to hold them.`,
    ],
  })
}

/** Whether `--template` is on the command line with no name to read, an empty one included. */
export const isTemplateUnnamed = (asked: ValueFlagReading): boolean =>
  asked.given && (asked.value ?? '').trim() === ''

/**
 * What `init` says about a `--template` given no name, on every road: the
 * person asked for a template, and neither a blank app nor a tool's default is
 * the one she meant. Beside `--from`, the guidance lists those that fit the tool.
 */
export const TEMPLATE_UNNAMED = {
  headline: '--template was given no name, so nothing was written.',
  detail: ['sovrium templates lists the names it takes.'],
  guidance: 'Name one, or leave the flag out:\n  sovrium init <dir> --template <name>',
} as const

/**
 * Choose the template `source` lands in.
 *
 * @param catalog - the bundled templates, in gallery order.
 * @param source - the fetch source `--from` names.
 * @param asked - the `--template` flag as given; one without a name is refused
 *   rather than read as the default, which would drop what the person typed.
 */
export const chooseSourceTemplate = (
  catalog: TemplateCatalog,
  source: Source,
  asked: ValueFlagReading
): SourceTemplateChoice => {
  if (!asked.given) return defaultTemplate(catalog, source)
  if (asked.value === undefined || isTemplateUnnamed(asked)) {
    return refused(catalog, source, TEMPLATE_UNNAMED)
  }
  return namedTemplate(catalog, source, asked.value)
}
