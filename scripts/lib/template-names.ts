/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * From a template's slug to what is written about it: its stories and captures under
 * `docs/user-stories/template-apps/`, its specs under `specs/templates/`.
 *
 * A template is named for the job it does, and those directories carry its slug. The
 * templates that were named after a tool have directories named after that tool instead,
 * until they are renamed. So a slug resolves in two steps, and no step reads the text of
 * a slug to guess a tool from it:
 *
 *   1. the directory named by the slug, when it exists;
 *   2. else every directory named by one of the template's other names in the catalogue:
 *      a former slug (`formerly`), a tool whose import lands in it (`importFrom`), or the
 *      vendor of such a tool (`vendors.yaml`, for a vendor whose products are several
 *      import tools). Several when a template took over several others.
 *
 * With neither, the answer is the directory the slug would name: a reader finds nothing
 * there, and a writer creates the right one. Once every directory carries its template's
 * slug, step 2 finds nothing to do and can go.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { REPO_ROOT } from './drift/walk'
import {
  CATALOG_PATH,
  TEMPLATE_APPS_DIR,
  TEMPLATE_CATALOGUE,
  TEMPLATE_SPECS_DIR,
} from './template-root'
import {
  TEMPLATE_VENDORS_FILE,
  parseTemplateVendors,
  vendorSlug,
  type TemplateVendor,
} from './template-vendors'

/** What the catalogue says of one template's other names. */
export interface TemplateNaming {
  readonly importFrom?: readonly string[]
  readonly formerly?: readonly string[]
}

/** `src/templates/catalog.json`, by slug. */
export type TemplateNamings = Readonly<Record<string, TemplateNaming>>

/**
 * Every name a template answers to in this repository, its own slug first. A slug the
 * catalogue does not hold (a retired template, a fixture) has its own name only. Pure.
 */
export const templateNames = (
  slug: string,
  namings: TemplateNamings,
  vendors: readonly TemplateVendor[]
): readonly string[] => {
  const { importFrom = [], formerly = [] } = namings[slug] ?? {}
  const sellers = vendors.filter((vendor) =>
    vendor.importTools.some((tool) => importFrom.includes(tool))
  )
  return [
    ...new Set([
      slug,
      ...formerly,
      ...importFrom,
      ...sellers.map((vendor) => vendorSlug(vendor.name)),
    ]),
  ]
}

/** The directory names a template resolves to, by the two steps above; never empty. Pure. */
export const templateDirNames = (
  names: readonly string[],
  exists: (name: string) => boolean
): readonly string[] => {
  const [slug = '', ...others] = names
  if (exists(slug)) return [slug]
  const found = others.filter(exists)
  return found.length > 0 ? found : [slug]
}

// =============================================================================
// Reading the tree
// =============================================================================

/**
 * The slugs of {@link TEMPLATE_CATALOGUE}'s `order`: every template the build ships. A
 * missing or malformed catalogue throws, so a caller never reads "no template" off a
 * broken file.
 */
export const catalogueSlugs = (root: string): readonly string[] => {
  const raw = Bun.YAML.parse(readFileSync(join(root, TEMPLATE_CATALOGUE), 'utf8')) as unknown
  const order =
    typeof raw === 'object' && raw !== null && 'order' in raw
      ? (raw as { readonly order: unknown }).order
      : undefined
  if (!Array.isArray(order) || !order.every((slug) => typeof slug === 'string')) {
    throw new Error(`${TEMPLATE_CATALOGUE}: \`order\` is not a list of slugs`)
  }
  return order as readonly string[]
}

/**
 * The templates that are specified and not built yet: their stories and specs come before
 * their overlay (`docs/user-stories/template-apps/README.md`, "The order of work"). One list
 * of slugs, kept out of the catalogue's sources on purpose: nothing that builds, lists or
 * ships a template reads it. A slug joins it in the commit that adds its stories or specs,
 * and leaves it in the commit that adds its overlay and its `order` row.
 */
export const UPCOMING_TEMPLATES_FILE = 'scripts/baselines/upcoming-templates.json'

/** The slugs of {@link UPCOMING_TEMPLATES_FILE}. Throws on a missing or malformed list. */
export const upcomingSlugs = (root: string): readonly string[] => {
  const raw = JSON.parse(readFileSync(join(root, UPCOMING_TEMPLATES_FILE), 'utf8')) as unknown
  if (!Array.isArray(raw) || !raw.every((slug) => typeof slug === 'string')) {
    throw new Error(`${UPCOMING_TEMPLATES_FILE}: not a list of slugs`)
  }
  return raw as readonly string[]
}

/** What the tree says around the declared slugs. */
export interface UpcomingContext {
  /** The catalogue's `order`. */
  readonly shipped: readonly string[]
  /** Every name a shipped template answers to ({@link templateNames}), by its slug. */
  readonly namesOf: (slug: string) => readonly string[]
  /** Whether a slug has a `stories.md` or at least one spec under its own name. */
  readonly specified: (slug: string) => boolean
}

const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/** Why each declaration that no longer holds must be corrected; empty when all hold. Pure. */
export const upcomingProblems = (
  upcoming: readonly string[],
  { shipped, namesOf, specified }: UpcomingContext
): readonly string[] =>
  upcoming.flatMap((slug, index) => {
    if (!KEBAB.test(slug)) return [`\`${slug}\` is not kebab-case`]
    if (upcoming.indexOf(slug) !== index) return [`\`${slug}\` is listed twice`]
    if (shipped.includes(slug)) {
      return [`\`${slug}\` is in ${TEMPLATE_CATALOGUE}: it is built, take it off the list`]
    }
    const holder = shipped.find((other) => namesOf(other).includes(slug))
    if (holder !== undefined) return [`\`${slug}\` is another name of the template \`${holder}\``]
    return specified(slug)
      ? []
      : [
          `\`${slug}\` has neither ${TEMPLATE_APPS_DIR}/${slug}/stories.md nor a spec under ${TEMPLATE_SPECS_DIR}/${slug}/`,
        ]
  })

let tree: { readonly namings: TemplateNamings; readonly vendors: readonly TemplateVendor[] }

/** Read once per process: a selection asks for the same catalogue once per changed file. */
const readTree = (): typeof tree =>
  (tree ??= {
    namings: JSON.parse(readFileSync(join(REPO_ROOT, CATALOG_PATH), 'utf8')) as TemplateNamings,
    vendors: parseTemplateVendors(readFileSync(join(REPO_ROOT, TEMPLATE_VENDORS_FILE), 'utf8'))
      .vendors,
  })

/** {@link templateNames} over this repository's catalogue. */
export const templateNamesOf = (slug: string): readonly string[] => {
  const { namings, vendors } = readTree()
  return templateNames(slug, namings, vendors)
}

const dirNamesUnder = (parent: string, slug: string): readonly string[] =>
  templateDirNames(templateNamesOf(slug), (name) => existsSync(join(REPO_ROOT, parent, name)))

/** Every spec directory of a template, repo-relative. */
export const templateSpecDirs = (slug: string): readonly string[] =>
  dirNamesUnder(TEMPLATE_SPECS_DIR, slug).map((name) => `${TEMPLATE_SPECS_DIR}/${name}`)

/** The directory holding a template's stories and captures, repo-relative. */
export const templateStoriesDir = (slug: string): string =>
  `${TEMPLATE_APPS_DIR}/${dirNamesUnder(TEMPLATE_APPS_DIR, slug)[0] ?? slug}`
