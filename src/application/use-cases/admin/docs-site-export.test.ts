/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What stops the link matcher reading documentation ABOUT markdown as markdown.
 *
 * `MARKDOWN_LINK` matches link syntax, and a corpus documenting a markdown
 * renderer quotes that syntax constantly. Read straight through a code span, ``
 * `- [title](url): description` `` would be published as `- title: description`
 * and `` `![alt](src)` `` as `!alt`, and `Docs Payload Drift` would not see it:
 * the output is byte-consistent with itself. The two texts at the bottom are
 * the ordinary shape of such a specimen.
 */

import { describe, expect, test } from 'bun:test'
import {
  fragmentLinkRefusal,
  renderExportManifest,
  flattenUnresolvableLinks,
  isPlainExportFileName,
  ownedExportFiles,
  unresolvableTargets,
} from './docs-site-export'

describe('unresolvableTargets — code spans are specimens, not links', () => {
  test('ignores a relative target quoted inside a code span', () => {
    expect(unresolvableTargets('the shape is `- [title](url): description` here')).toEqual([])
  })

  test('still reports the same target written as prose', () => {
    expect(unresolvableTargets('see [Action Ownership](index.md#x)')).toEqual(['index.md#x'])
  })

  test('reads the prose on both sides of a code span', () => {
    expect(unresolvableTargets('[a](p.md) then `[b](q.md)` then [c](r.md)')).toEqual([
      'p.md',
      'r.md',
    ])
  })

  test('ignores a target inside a backtick fence', () => {
    expect(unresolvableTargets('```md\n- [title](url): description\n```\n')).toEqual([])
  })

  test('ignores a target inside a tilde fence', () => {
    expect(unresolvableTargets('~~~\n[a](b.md)\n~~~\n')).toEqual([])
  })

  test('resumes reading prose after a fence closes', () => {
    expect(unresolvableTargets('```\n[a](b.md)\n```\nafter [c](d.md)')).toEqual(['d.md'])
  })

  test('a double-backtick span may hold a backtick and still shields its link', () => {
    expect(unresolvableTargets('``a ` and [b](c.md)`` then [d](e.md)')).toEqual(['e.md'])
  })

  test('a fence whose body holds a lone backtick still shields its link', () => {
    expect(unresolvableTargets('````\n`[a](b.md)`\n````\ntail [c](d.md)')).toEqual(['d.md'])
  })

  test('an unmatched backtick is literal text, not an opener that swallows the rest', () => {
    expect(unresolvableTargets('lone ` backtick then [a](b.md)')).toEqual(['b.md'])
  })

  test('a web-resolvable target inside a code span is silent either way', () => {
    expect(unresolvableTargets('`[a](https://e.tld)` and [b](/en/docs/cli)')).toEqual([])
  })
})

describe('fragmentLinkRefusal — refuses prose, not specimens', () => {
  test('does not refuse a fragment quoting link syntax in a code span', () => {
    expect(
      fragmentLinkRefusal('en/pages', 'write `- [title](url): description` per line')
    ).toBeUndefined()
  })

  test('does not refuse a fragment quoting link syntax in a fence', () => {
    expect(
      fragmentLinkRefusal('en/pages', 'Example:\n\n```md\n[text](./other.md)\n```\n')
    ).toBeUndefined()
  })

  test('still refuses a real relative link in prose', () => {
    expect(fragmentLinkRefusal('en/pages', 'see [DEC-018](../../decisions/018.md)')).toMatch(
      /cannot resolve/
    )
  })
})

describe('flattenUnresolvableLinks — rewrites prose, reassembles code verbatim', () => {
  test('leaves a code span untouched', () => {
    const markdown = 'the shape is `- [title](url): description` here'
    expect(flattenUnresolvableLinks(markdown)).toBe(markdown)
  })

  test('still flattens the same link written as prose', () => {
    expect(flattenUnresolvableLinks('see [Action Ownership](index.md#x) below')).toBe(
      'see Action Ownership below'
    )
  })

  test('flattens around a shielded span without disturbing it', () => {
    expect(flattenUnresolvableLinks('[a](p.md) `[b](q.md)` [c](r.md)')).toBe('a `[b](q.md)` c')
  })

  test('leaves a fenced block untouched and flattens the prose after it', () => {
    expect(flattenUnresolvableLinks('```md\n[a](b.md)\n```\nafter [c](d.md)')).toBe(
      '```md\n[a](b.md)\n```\nafter c'
    )
  })

  test('leaves a tilde fence untouched', () => {
    const markdown = '~~~\n[a](b.md)\n~~~\n'
    expect(flattenUnresolvableLinks(markdown)).toBe(markdown)
  })

  test('a fence containing a backtick survives intact', () => {
    const markdown = '````md\nuse `![alt](src)` inline\n````\n'
    expect(flattenUnresolvableLinks(markdown)).toBe(markdown)
  })

  test('a double-backtick span containing a backtick survives intact', () => {
    expect(flattenUnresolvableLinks('``a ` [b](c.md)`` and [d](e.md)')).toBe(
      '``a ` [b](c.md)`` and d'
    )
  })

  test('an external link inside a code span is not touched either', () => {
    const markdown = '`[spec](https://llmstxt.org)`'
    expect(flattenUnresolvableLinks(markdown)).toBe(markdown)
  })

  test('reproduces a document with no unresolvable link byte for byte', () => {
    const markdown =
      '# Title\n\nProse with `a code span` and a [real link](/en/docs/cli).\n\n```ts\nconst x = `t`\n```\n\n~~~\nraw\n~~~\n\nTail.\n'
    expect(flattenUnresolvableLinks(markdown)).toBe(markdown)
  })
})

/** Two criteria that quote link and image syntax inside a code span, verbatim. */
const QUOTED_SYNTAX_CRITERIA: readonly { readonly id: string; readonly text: string }[] = [
  {
    id: 'APP-PAGES-LLMS-003',
    text: 'Each page is a `- [title](url): description` bullet under its section',
  },
  {
    id: 'APP-PAGES-MARKDOWN-045',
    text: 'Image syntax (`![alt](src)`) renders an `<img>` with `alt` and a scheme-allowed `src`',
  },
]

describe('a criterion quoting link or image syntax in a code span', () => {
  for (const criterion of QUOTED_SYNTAX_CRITERIA)
    test(`${criterion.id} passes through untouched`, () => {
      expect(unresolvableTargets(criterion.text)).toEqual([])
      expect(flattenUnresolvableLinks(criterion.text)).toBe(criterion.text)
    })
})

/** A minimal manifest article for the ordering tests. */
const article = (slug: string, order: number) => ({
  slug,
  title: slug.toUpperCase(),
  description: '',
  keywords: [],
  order,
  sidebarLabel: slug,
  body: '',
  documents: [],
  stories: [],
})

describe('renderExportManifest — the index a docs site reads', () => {
  const sections = [
    {
      slug: 'b',
      title: 'B',
      order: 20,
      tab: 'learn',
      articles: [article('b2', 2), article('b1', 1)],
    },
    { slug: 'a', title: 'A', order: 10, tab: 'platform', articles: [article('a1', 1)] },
  ]

  test('orders sections and articles by their order, and tabs by first appearance', () => {
    const manifest = JSON.parse(
      renderExportManifest({ sections, files: ['b2.md', 'a1.md', 'b1.md'], engine: '1.2.3' })
    ) as {
      readonly tabs: readonly string[]
      readonly sections: readonly { slug: string; articles: readonly { slug: string }[] }[]
      readonly files: readonly string[]
      readonly engine: string
    }
    expect(manifest.engine).toBe('1.2.3')
    expect(manifest.tabs).toEqual(['platform', 'learn'])
    expect(manifest.sections.map((section) => section.slug)).toEqual(['a', 'b'])
    expect(manifest.sections[1]?.articles.map((entry) => entry.slug)).toEqual(['b1', 'b2'])
    expect(manifest.files).toEqual(['a1.md', 'b1.md', 'b2.md'])
  })

  test('is a pure function of its input — no timestamp, no path', () => {
    const input = { sections, files: ['a1.md'], engine: '1.2.3' }
    expect(renderExportManifest(input)).toBe(renderExportManifest(input))
    expect(renderExportManifest(input).endsWith('}\n')).toBe(true)
  })
})

describe('ownedExportFiles — a tampered manifest cannot name a path outside the export', () => {
  test('keeps plain sibling file names', () => {
    expect(ownedExportFiles({ files: ['tables.md', 'pages.md'] })).toEqual([
      'tables.md',
      'pages.md',
    ])
  })

  test('drops traversal, absolute, nested, self and NUL entries', () => {
    const hostile = [
      '../outside.md',
      '..',
      '.',
      '',
      '/etc/passwd',
      'nested/a.md',
      '..\\outside.md',
      'C:\\Windows\\a.md',
      'a.md\0/../../x',
      42,
      null,
    ]
    expect(ownedExportFiles({ files: [...hostile, 'kept.md'] })).toEqual(['kept.md'])
    expect(hostile.filter(isPlainExportFileName)).toEqual([])
  })

  test('a manifest without a files array owns nothing', () => {
    expect(ownedExportFiles(null)).toEqual([])
    expect(ownedExportFiles('files')).toEqual([])
    expect(ownedExportFiles({ files: 'a.md' })).toEqual([])
    expect(ownedExportFiles({})).toEqual([])
  })
})
