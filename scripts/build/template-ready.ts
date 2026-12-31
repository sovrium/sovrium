/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The two facts `catalog.yaml` states about some templates, beside `order`:
 *
 *   ready: [crm]               # passed the ready-to-use bar
 *   bringIn: { crm: /bring-in }  # the page where a person brings their data in
 *
 * The generator writes them into the template's catalogue entry, where the
 * desktop app reads them when it is built. Both are for an app offered by need:
 * the generator refuses either for any other template, and a page the template
 * does not have. Pure: the generator passes what it composed, and throws on the
 * message {@link readyFactsFrom} or {@link readyProblem} returns.
 */

import { dirname, join, normalize } from 'node:path/posix'

/** What `catalog.yaml` says: the marked slugs, and each slug's import page. */
export interface ReadyFacts {
  readonly ready: readonly string[]
  readonly bringIn: Readonly<Record<string, string>>
}

/** One file of a template, by its path there; `undefined` when it has none. */
type ReadTemplateFile = (slug: string, path: string) => string | undefined

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * The two facts as `catalog.yaml` states them, or what is wrong with their
 * shape. A `handWritten` entry is copied as written, so neither may sit there,
 * where nothing would check it.
 */
export const readyFactsFrom = (catalog: Readonly<Record<string, unknown>>): ReadyFacts | string => {
  const { ready = [], bringIn = {}, handWritten } = catalog
  if (!Array.isArray(ready) || !ready.every((slug) => typeof slug === 'string')) {
    return 'ready must be a list of strings'
  }
  if (!isRecord(bringIn) || !Object.values(bringIn).every((page) => typeof page === 'string')) {
    return 'bringIn must map template slugs to page paths'
  }
  const inside = Object.entries(isRecord(handWritten) ? handWritten : {}).find(
    ([, entry]) => isRecord(entry) && ('ready' in entry || 'bringIn' in entry)
  )
  return inside === undefined
    ? { ready, bringIn: bringIn as Readonly<Record<string, string>> }
    : `handWritten.${inside[0]} holds ready or bringIn: say it in the file's own list`
}

/** The path of every page a template's `app.yaml` declares, each `$ref` followed. */
const pagePaths = (slug: string, read: ReadTemplateFile): readonly string[] => {
  const pathsIn = (node: unknown, from: string, seen: readonly string[]): readonly string[] => {
    if (Array.isArray(node)) return node.flatMap((item) => pathsIn(item, from, seen))
    if (!isRecord(node)) return []
    const { $ref: ref, path } = node
    if (typeof path === 'string') return [path]
    if (typeof ref !== 'string') return []
    const file = normalize(join(dirname(from), ref))
    const text = seen.includes(file) ? undefined : read(slug, file)
    return text === undefined ? [] : pathsIn(Bun.YAML.parse(text), file, [...seen, file])
  }
  const app: unknown = Bun.YAML.parse(read(slug, 'app.yaml') ?? '')
  return isRecord(app) ? pathsIn(app['pages'], 'app.yaml', []) : []
}

/** The first rule the facts break, naming the slug, or `undefined`. */
export const readyProblem = (
  { ready, bringIn }: ReadyFacts,
  jobs: ReadonlyMap<string, { readonly need?: string }>,
  read: ReadTemplateFile
): string | undefined => {
  const slugProblem = (key: keyof ReadyFacts, slug: string): string | undefined => {
    const job = jobs.get(slug)
    if (job === undefined) return `${key} names ${slug}, which is no template`
    return job.need === undefined
      ? `${key} names ${slug}, whose jobs name no need: it is not offered by need`
      : undefined
  }
  // A page with a parameter opens on one record, never on its own.
  const pageProblem = (slug: string, page: string): string | undefined =>
    page.includes(':') || !pagePaths(slug, read).includes(page)
      ? `bringIn gives ${slug} the page ${page}, which the template does not have`
      : undefined
  const twice = ready.find((slug, index) => ready.indexOf(slug) !== index)
  return [
    twice === undefined ? undefined : `ready lists ${twice} twice`,
    ...ready.map((slug) => slugProblem('ready', slug)),
    ...Object.entries(bringIn).map(
      ([slug, page]) => slugProblem('bringIn', slug) ?? pageProblem(slug, page)
    ),
  ].find((problem) => problem !== undefined)
}

/** The keys `slug`'s catalogue entry carries, absent when nothing is said. */
export const readyKeys = (
  { ready, bringIn }: ReadyFacts,
  slug: string
): Readonly<Record<string, unknown>> => ({
  ...(ready.includes(slug) ? { ready: true } : {}),
  ...(Object.hasOwn(bringIn, slug) ? { bringIn: bringIn[slug] } : {}),
})
