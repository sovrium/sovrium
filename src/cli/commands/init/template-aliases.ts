/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The names `--template` accepts, and the old template repository addresses.
 *
 * A `--template` name is a live slug of the catalogue it is handed, so
 * `sovrium templates --json` and `init` can never disagree on it, or a name in
 * a template's list of former names: a name it shipped under before a rename,
 * which still opens it, with a notice, until the next minor release. A name in
 * a `replaces` list is retired and opens nothing. The old
 * `sovrium/<name>-template` repository addresses are read here too, as local
 * aliases of the embedded templates. Pure, so the unit tests drive it with a
 * fixture catalogue.
 */

import type { TemplateCatalog } from '@/cli/commands/templates-catalog'

/**
 * A name `--template` resolved to: the slug to scaffold, and `renamedFrom`
 * when the name was a former name of that template.
 */
export interface ResolvedTemplateSlug {
  readonly slug: string
  readonly renamedFrom?: string
}

/** The template whose former names include `name`, or `undefined`. */
const renamedTemplate = (catalog: TemplateCatalog, name: string): string | undefined =>
  Object.entries(catalog).find(([, entry]) => entry.formerly?.includes(name) === true)?.[0]

/**
 * The template a `--template` name opens: a live slug, a former name's
 * template (with `renamedFrom`), or `undefined` for a name no entry answers to.
 */
export const resolveTemplateSlug = (
  catalog: TemplateCatalog,
  name: string
): ResolvedTemplateSlug | undefined => {
  if (Object.hasOwn(catalog, name)) return { slug: name }
  const renamed = renamedTemplate(catalog, name)
  return renamed === undefined ? undefined : { slug: renamed, renamedFrom: name }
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
 * embedded template and never reaches the network. `name` is the name in the
 * address and `slug` the template it opens: the same for a live slug, the
 * renamed template for a former name. `undefined` for any other address,
 * another owner, or a name no template answers to (a retired one included):
 * those stay remote references.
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

/** The line `init` prints when a former name opened the template that now carries it. */
export const renderRenameNotice = (former: string, slug: string): string =>
  `"${former}" is now named "${slug}", so this scaffolds ${slug}. ` +
  `Use --template ${slug}: the old name stops working at the next minor release.`

/** The line `init` prints when an old repository address opened the bundled template. */
export const renderRepositoryHint = (slug: string): string =>
  `The template repositories were removed, so this scaffolds the bundled ${slug} template ` +
  `with no download: use --template ${slug}.`

/**
 * The bundled template a `--template` value stands for, by its slug, a former
 * name or an old repository address, with the line to print about the last two.
 * `undefined` for any other value: a GitHub reference, or an unknown name.
 */
export const resolveBundledTemplate = (
  catalog: TemplateCatalog,
  value: string
): { readonly slug: string; readonly notice: string | undefined } | undefined => {
  const alias = aliasForRepository(catalog, value)
  if (alias !== undefined) return { slug: alias.slug, notice: renderRepositoryHint(alias.slug) }
  const resolved = resolveTemplateSlug(catalog, value)
  if (resolved === undefined) return undefined
  const { slug, renamedFrom } = resolved
  return {
    slug,
    notice: renamedFrom === undefined ? undefined : renderRenameNotice(renamedFrom, slug),
  }
}
