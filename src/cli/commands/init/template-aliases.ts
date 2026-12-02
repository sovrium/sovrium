/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Retired template names, read from the catalogue's `replaces` lists.
 *
 * When a template is retired, the template that takes it over lists the old
 * name in its `replaces`, and for one minor version `init --template <old>`
 * scaffolds the successor with a notice. Nothing else holds the map: every
 * function here inverts the lists of the catalogue it is handed, so
 * `sovrium templates --json` and `init` can never disagree on it. Pure, so the
 * unit tests drive it with a fixture catalogue.
 */

import { templateRepositoryUrl } from '@/cli/commands/templates-render'
import type { TemplateCatalog, TemplateCatalogEntry } from '@/cli/commands/templates-catalog'

/** A name `--template` resolved to: the slug to scaffold, and the retired name it came from. */
export interface ResolvedTemplateSlug {
  readonly slug: string
  readonly replaced?: string
}

/** The first entry, in gallery order, whose `replaces` holds `name`. */
const successorOf = (catalog: TemplateCatalog, name: string): string | undefined =>
  Object.entries(catalog).find(([, entry]) => entry.replaces?.includes(name) === true)?.[0]

/**
 * The template a `--template` name opens. A live slug wins, so a name is never
 * redirected while its own template still ships; otherwise the template whose
 * `replaces` holds the name, with `replaced` set. `undefined` for a name no
 * entry knows.
 */
export const resolveTemplateSlug = (
  catalog: TemplateCatalog,
  name: string
): ResolvedTemplateSlug | undefined => {
  if (Object.hasOwn(catalog, name)) return { slug: name }
  const successor = successorOf(catalog, name)
  return successor === undefined ? undefined : { slug: successor, replaced: name }
}

/** `https://github.com/sovrium/airtable-alternative` → `sovrium/airtable-alternative`. */
export const templateRepositoryName = (slug: string): string =>
  templateRepositoryUrl(slug).replace(/^https:\/\/github\.com\//, '')

/**
 * The template an old `sovrium/<name>-template` repository address now points
 * at, for the hint a 404 on it prints. A retired name maps to its successor
 * first (the old repository is gone even while its slug still ships); a live
 * slug's `-template` spelling maps to the slug itself, whose repository is now
 * `-alternative`. `undefined` for another owner, another spelling, or a
 * repository that is still the template's live address (the starter's).
 */
export const aliasForRepository = (
  catalog: TemplateCatalog,
  owner: string,
  repo: string
): { readonly slug: string; readonly replaced: string } | undefined => {
  const suffix = '-template'
  if (owner.toLowerCase() !== 'sovrium' || !repo.endsWith(suffix)) return undefined
  const name = repo.slice(0, -suffix.length)
  const slug = successorOf(catalog, name) ?? (Object.hasOwn(catalog, name) ? name : undefined)
  if (slug === undefined || templateRepositoryName(slug) === `sovrium/${repo}`) return undefined
  return { slug, replaced: name }
}

/** The line a 404 on a renamed template repository adds. */
export const renderRepositoryHint = (slug: string): string =>
  `The template was renamed: use --template ${slug}, or ${templateRepositoryName(slug)}.`

/**
 * The notice `init` prints when a retired name opened its successor: both
 * names, the successor's title, and that the old name goes away.
 */
export const renderAliasNotice = (
  replaced: string,
  slug: string,
  entry: Pick<TemplateCatalogEntry, 'name'> | undefined
): string =>
  `Template "${replaced}" was renamed "${slug}"${entry === undefined ? '' : ` (${entry.name})`}. ` +
  `Scaffolding ${slug}; the old name is removed in the next minor release.`
