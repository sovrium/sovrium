/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The manual's structure, asserted on FIXTURES rather than on the real
 * registry.
 *
 * `docs-structure.test.ts` already reconciles the registry against the corpus
 * on disk. What is left to prove here is the projection itself — the ordering
 * that makes `--full` byte-stable, the address grammar, and the pairing of a
 * fragment's directive names with its manifest's schema values — and each of
 * those is only decidable against inputs a test controls.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  articleAddress,
  directiveRegistryFor,
  findArticle,
  findSection,
  locatedArticles,
  renderLlmsIndex,
  renderManualArticle as renderManualRendering,
  renderSectionIndex,
  renderTableOfContents,
} from '@/application/use-cases/admin/docs-manual'
import type { ManualArticle, ManualSection } from '@/application/use-cases/admin/docs-manual'

/** The rendered article, or a line naming the refusal, so an expectation of text fails loudly. */
const renderManualArticle = (input: Parameters<typeof renderManualRendering>[0]): string => {
  const outcome = renderManualRendering(input)
  return outcome.ok ? outcome.value : `refused: ${String(outcome.error)}`
}

const article = (overrides: Partial<ManualArticle> & { readonly slug: string }): ManualArticle => ({
  title: `Title of ${overrides.slug}`,
  description: `What ${overrides.slug} covers.`,
  keywords: ['sovrium'],
  order: 10,
  sidebarLabel: overrides.slug,
  body: `/repo/src/domain/models/app/${overrides.slug}.docs.md`,
  documents: [],
  stories: [],
  ...overrides,
})

const SECTIONS: readonly ManualSection[] = [
  {
    slug: 'beta',
    title: 'Beta',
    order: 20,
    tab: 'platform',
    articles: [article({ slug: 'b-late', order: 20 }), article({ slug: 'b-early', order: 10 })],
  },
  {
    slug: 'alpha',
    title: 'Alpha',
    order: 10,
    tab: 'platform',
    articles: [article({ slug: 'a-one', order: 10 })],
  },
]

describe('the manual iterates in a DECLARED order, never a written one', () => {
  test('sections and articles are walked by `order`, not by array position', () => {
    // `--full` is a pure function of the binary — two runs produce identical
    // bytes — and that holds only if the iteration cannot depend on how a
    // manifest array happened to be written. Both arrays above are deliberately
    // out of order.
    expect(locatedArticles(SECTIONS).map(articleAddress)).toEqual([
      'alpha/a-one',
      'beta/b-early',
      'beta/b-late',
    ])
  })

  test('the table of contents names every section AND the address to type', () => {
    // The entry point an agent reads first, so a section missing from it is a
    // section nobody discovers — and a title without its address is a guess.
    const toc = renderTableOfContents(SECTIONS)
    expect(toc.indexOf('Alpha')).toBeLessThan(toc.indexOf('Beta'))
    expect(toc).toContain('`alpha/a-one`')
    expect(toc).toContain('`beta/b-late`')
    expect(toc).toContain('What a-one covers.')
  })

  test('a section index lists its own articles and nobody else’s', () => {
    const index = renderSectionIndex(SECTIONS[1] as ManualSection)
    expect(index).toContain('`alpha/a-one`')
    expect(index).not.toContain('beta/')
  })

  test('the llms index keeps the same order as the table of contents', () => {
    const llms = renderLlmsIndex(SECTIONS)
    expect(llms.indexOf('alpha/a-one')).toBeLessThan(llms.indexOf('beta/b-early'))
    expect(llms.indexOf('beta/b-early')).toBeLessThan(llms.indexOf('beta/b-late'))
  })
})

describe('an article is addressed by section/slug, or by slug alone', () => {
  test('a qualified address resolves', () => {
    expect(findArticle(SECTIONS, 'beta/b-early')?.article.slug).toBe('b-early')
  })

  test('a bare slug resolves too, because slugs are unique manual-wide', () => {
    // A reader who has just seen `b-early` in a search result should not have
    // to look up which section it lives in before they can read it.
    expect(findArticle(SECTIONS, 'b-early')?.section.slug).toBe('beta')
  })

  test('a right slug under a section that no longer holds it resolves to where it lives', () => {
    // An address written before the article moved to another section, kept
    // in a bookmark or an installed Agent Skill, keeps answering.
    expect(findArticle(SECTIONS, 'alpha/b-early')?.section.slug).toBe('beta')
    expect(findArticle(SECTIONS, 'retired/b-early')?.section.slug).toBe('beta')
  })

  test('an unknown slug under a real section does not resolve', () => {
    expect(findArticle(SECTIONS, 'alpha/nope')).toBeUndefined()
  })

  test('an unknown section and an unknown article both answer undefined', () => {
    expect(findSection(SECTIONS, 'gamma')).toBeUndefined()
    expect(findArticle(SECTIONS, 'nope')).toBeUndefined()
  })
})

describe('the directive registry is paired by POSITION', () => {
  const First = Schema.Struct({ alpha: Schema.optional(Schema.String) })
  const Second = Schema.Struct({ beta: Schema.optional(Schema.Boolean) })

  test('the nth directive name takes the nth manifest document', () => {
    // A directive names a schema by STRING and the manifest carries it by
    // VALUE; nothing but the order connects them, which is exactly what
    // `docs-structure.test.ts` asserts from the other end.
    const body = [
      '# T',
      '',
      '<!-- sovrium:options FirstSchema -->',
      '',
      '<!-- sovrium:options SecondSchema -->',
    ].join('\n')
    const registry = directiveRegistryFor(article({ slug: 'x', documents: [First, Second] }), body)
    expect(Object.keys(registry)).toEqual(['FirstSchema', 'SecondSchema'])
    // Identity, not shape: the registry must hold the schema's OWN AST node, or
    // the expansion walks something that merely looks like it.
    expect(registry['SecondSchema'] === (Second.ast as unknown)).toBe(true)
  })

  test('a key holding a colon and a hyphen is read in full', () => {
    const registry = directiveRegistryFor(
      article({ slug: 'x', documents: [First] }),
      '<!-- sovrium:options type:record-field depth=2 -->'
    )
    expect(Object.keys(registry)).toEqual(['type:record-field'])
  })

  test('a document that is not a schema contributes no entry', () => {
    // Which makes the directive naming it a refusal BY NAME at expansion time,
    // rather than a table silently expanded from nothing.
    const registry = directiveRegistryFor(
      article({ slug: 'x', documents: [undefined] }),
      '<!-- sovrium:options Ghost -->'
    )
    expect(registry['Ghost']).toBeUndefined()
  })
})

describe('an article is not titled twice', () => {
  test('the fragment’s own H1 and summary give way to the manifest’s', () => {
    // Every fragment opens with a heading and a blockquote, because a fragment
    // is also a file somebody reads on disk. The manifest carries the same two
    // strings and they are the ones the manual is indexed by, so rendering both
    // would open every article with its title twice.
    const rendered = renderManualArticle({
      article: article({ slug: 'x', title: 'Canonical', description: 'Canonical summary.' }),
      body: ['# Fragment Heading', '', '> Fragment summary.', '', 'The prose.'].join('\n'),
      behaviour: [],
    })
    expect(rendered).toContain('# Canonical')
    expect(rendered).not.toContain('Fragment Heading')
    expect(rendered).not.toContain('Fragment summary.')
    expect(rendered).toContain('The prose.')
  })

  test('a fragment opening with prose keeps every byte', () => {
    const rendered = renderManualArticle({
      article: article({ slug: 'x', title: 'Canonical', description: 'S.' }),
      body: 'Straight into the prose.\n\n## A heading\n',
      behaviour: [],
    })
    expect(rendered).toContain('Straight into the prose.')
    expect(rendered).toContain('## A heading')
  })

  test('the Behaviour block is rendered from the cited stories', () => {
    const rendered = renderManualArticle({
      article: article({ slug: 'x' }),
      body: 'Prose.',
      behaviour: [{ id: 'US-X', title: 'A story', criteria: ['it does the thing'] }],
    })
    expect(rendered).toContain('## Behaviour')
    expect(rendered).toContain('it does the thing')
    // The spec ID is kept for `--format json` and never printed in the prose.
    expect(rendered).not.toContain('US-X')
  })
})
