/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { defineSection } from './define'
import type { DocSection } from './define'

/** One rail group cut out of a section: its own slug, title and order, the articles it takes. */
export interface RailGroup {
  readonly slug: string
  readonly title: string
  readonly order: number
  readonly slugs: readonly string[]
}

/**
 * Files part of an oversized section's articles in rail groups of their own.
 *
 * A rail group holds at most twenty articles. Each group takes the named
 * articles out of the parent, under the parent's tab; the parent keeps every
 * other article. An article keeps its slug, so an address written against the
 * parent still answers. A slug the parent does not hold is skipped, and the
 * article it meant stays in the parent: nothing is lost by a typo.
 */
export const regroup = <Name extends string>(
  parent: DocSection,
  groups: Readonly<Record<Name, RailGroup>>
): { readonly parent: DocSection; readonly groups: Readonly<Record<Name, DocSection>> } => {
  const entries: readonly (readonly [string, RailGroup])[] = Object.entries<RailGroup>(groups)
  const moved: ReadonlySet<string> = new Set(entries.flatMap(([, group]) => group.slugs))
  return {
    parent: defineSection({
      ...parent,
      articles: parent.articles.filter((article) => !moved.has(article.slug)),
    }),
    groups: Object.fromEntries(
      entries.map(([name, group]) => [
        name,
        defineSection({
          slug: group.slug,
          title: group.title,
          order: group.order,
          tab: parent.tab,
          articles: group.slugs.flatMap((slug) =>
            parent.articles.filter((article) => article.slug === slug)
          ),
        }),
      ])
    ) as Readonly<Record<Name, DocSection>>,
  }
}
