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
 * `sovrium templates --json` and `init` can never disagree on it. The old
 * `sovrium/<name>-template` repository addresses are read here too, as local
 * aliases of the embedded templates. Pure, so the unit tests drive it with a
 * fixture catalogue.
 */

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

/**
 * An old `sovrium/<name>-template` address: bare, `gh:`-prefixed or a full
 * `https://github.com/` URL, with an optional `.git`, trailing slash or `#ref`.
 */
const OLD_REPOSITORY_RE =
  /^(?:gh:|https:\/\/github\.com\/)?sovrium\/([A-Za-z0-9._-]+)-template(?:\.git)?\/?(?:#.*)?$/i

/**
 * The bundled template an old `sovrium/<name>-template` address stands for.
 *
 * Those repositories were copies of the templates this binary embeds, and they
 * are gone, so the address is read as a LOCAL alias: `init` scaffolds the
 * embedded template and never reaches the network. `name` is what `init`
 * resolves next (a retired name still prints its rename notice there) and
 * `slug` the template it opens. `undefined` for any other address, another
 * owner, or a name no template answers to: those stay remote references.
 */
export const aliasForRepository = (
  catalog: TemplateCatalog,
  reference: string
): { readonly name: string; readonly slug: string } | undefined => {
  const name = OLD_REPOSITORY_RE.exec(reference)?.[1]
  if (name === undefined) return undefined
  const resolved = resolveTemplateSlug(catalog, name)
  return resolved === undefined ? undefined : { name, slug: resolved.slug }
}

/** The line `init` prints when an old repository address opened the bundled template. */
export const renderRepositoryHint = (slug: string): string =>
  `The template repositories were removed, so this scaffolds the bundled ${slug} template ` +
  `with no download: use --template ${slug}.`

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
