#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Doc Description Length
 *
 * Every article of the in-binary manual carries a `description`, and
 * `sovrium docs --export` writes it into the article's frontmatter, where a
 * site publishing the manual ships it as `<meta name="description">`. The
 * manual's own SEO article documents that field at 160 characters, and search
 * engines cut a longer one mid-sentence, so a description over the limit is a
 * defect in every published copy of the manual.
 *
 * WHAT FAILS
 * ----------
 *   1. **A description over {@link MAX_DESCRIPTION_LENGTH} characters**,
 *      counted in code points (what a reader sees, so an accented letter is
 *      one), reported with its section, slug and length. The fix is prose in
 *      the section manifest (`src/docs/sections/<section>.ts`), owned by the
 *      manual's content owner: the point first, within the limit.
 *   2. **The walk floor.** Fewer than {@link MIN_ARTICLES} articles means the
 *      section registry stopped being read, and "no long description among
 *      zero articles" would read as clean for ever. The manual only grows.
 *   3. **The canaries**, both directions, through the same predicate.
 *
 * No baseline and no ignore list: a long description has one fix.
 *
 * What it does NOT check: that a description is accurate, leads with its
 * point, or is unique; the `title`, `keywords` or `sidebarLabel` lengths.
 *
 * Wiring: registered in the Global Drift Check gate as "Doc Description
 * Length" (`scripts/quality/check-drift.ts`). Skip flag:
 * `--skip-doc-description-length`.
 */

import { SECTIONS, type DocSection } from '@/docs/sections'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { canaryCensus, runCanaries, type Canary } from '../lib/drift/canaries'
import { assertFloor } from '../lib/drift/floors'
import { scopeNote } from '../lib/tool-output'
import type { DriftOutcome } from '../lib/drift-types'

/** The limit `pages[].meta.description` documents, and what search engines show. */
export const MAX_DESCRIPTION_LENGTH = 160

/** The manual only grows. */
export const MIN_ARTICLES = 300

/** A description's length as a reader counts it: code points, not UTF-16 units. */
export const descriptionLength = (description: string): number => [...description].length

export const isOverLimit = (description: string): boolean =>
  descriptionLength(description) > MAX_DESCRIPTION_LENGTH

export interface LongDescription {
  readonly section: string
  readonly slug: string
  readonly length: number
}

/** Every article whose description is over the limit, in registry order. */
export const findLongDescriptions = (
  sections: readonly DocSection[]
): { readonly articles: number; readonly long: readonly LongDescription[] } => {
  const all = sections.flatMap((section) =>
    section.articles.map((article) => ({ section: section.slug, article }))
  )
  const long = all
    .filter(({ article }) => isOverLimit(article.description))
    .map(({ section, article }) => ({
      section,
      slug: article.slug,
      length: descriptionLength(article.description),
    }))
  return { articles: all.length, long }
}

export const CANARIES: readonly Canary<string>[] = [
  {
    name: 'one character over the limit',
    input: 'x'.repeat(MAX_DESCRIPTION_LENGTH + 1),
    expect: 'flag',
    why: 'the comparison is off by one or reversed, so a description cut mid-sentence passes',
  },
  {
    name: 'exactly at the limit',
    input: 'x'.repeat(MAX_DESCRIPTION_LENGTH),
    expect: 'silent',
    why: 'the limit is exclusive, so a description the documented rule allows fails',
  },
  {
    name: 'accented letters at the limit',
    input: 'é'.repeat(MAX_DESCRIPTION_LENGTH),
    expect: 'silent',
    why: 'length is counted in UTF-16 units or bytes, so a non-ASCII description fails early',
  },
]

export const runDocDescriptionLength = (
  sections: readonly DocSection[] = SECTIONS
): DriftOutcome => {
  runCanaries('check-doc-description-length', CANARIES, isOverLimit)

  const { articles, long } = findLongDescriptions(sections)
  assertFloor({
    check: 'check-doc-description-length',
    name: 'manual article(s) in the section registry',
    actual: articles,
    min: MIN_ARTICLES,
    why: 'The manual only grows, so a smaller reading is a registry that stopped being read.',
  })

  scopeNote(
    'doc-description-length',
    `Doc Description Length scope — ${articles} article(s) in ${sections.length} section(s), ` +
      `${long.length} over ${MAX_DESCRIPTION_LENGTH} characters; ${canaryCensus(CANARIES)}; ` +
      'not covered: accuracy or uniqueness of a description, and the other frontmatter fields.'
  )

  if (long.length === 0) {
    return {
      ok: true,
      report: `Doc Description Length — ${articles} article(s), every description within ${MAX_DESCRIPTION_LENGTH} characters.`,
    }
  }

  return {
    ok: false,
    report: [
      `Doc Description Length — ${long.length} article description(s) over ${MAX_DESCRIPTION_LENGTH} characters:`,
      '',
      ...long.map(
        ({ section, slug, length }) => `      section ${section}, article ${slug}  (${length})`
      ),
      '',
      '  The description becomes the exported article\'s <meta name="description">, which',
      `  search engines cut past ${MAX_DESCRIPTION_LENGTH} characters. Shorten it, point first,`,
      "  in the manifest under src/docs/sections/ whose `slug:` is the section's.",
    ].join('\n'),
  }
}

if (import.meta.main) {
  try {
    const outcome = runDocDescriptionLength()
    if (!outcome.ok) {
      printStderr(outcome.report)
      process.exit(1)
    }
    console.log(outcome.report)
  } catch (error: unknown) {
    printStderr(
      `check-doc-description-length failed: ${error instanceof Error ? error.message : String(error)}`
    )
    process.exit(2)
  }
}
