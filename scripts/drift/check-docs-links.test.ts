/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  extractHeadingTexts,
  extractLinkTargets,
  extractRelativeTargets,
  findingKey,
  forgeSlugify,
  formatFindings,
  headingAnchorIds,
  linkAnchorOf,
  linkPathOf,
  parseIgnoreList,
  rendererFor,
} from './check-docs-links'

// =============================================================================
// extractRelativeTargets
// =============================================================================

describe('extractRelativeTargets', () => {
  test('collects relative inline link targets', () => {
    const md = [
      'See [sibling](./sibling.md) and [parent](../up/one.md).',
      'Also [bare](plain.md).',
    ].join('\n')

    expect(extractRelativeTargets(md)).toEqual(['./sibling.md', '../up/one.md', 'plain.md'])
  })

  test('skips every non-relative target form', () => {
    const md = [
      '[web](https://example.com/a.md)',
      '[mail](mailto:x@example.com)',
      '[proto](//cdn.example.com/a.md)',
      '[anchor](#section)',
      '[route](/en/docs/records-crud)',
    ].join('\n')

    expect(extractRelativeTargets(md)).toEqual([])
  })

  test('skips images — a missing image does not break navigation', () => {
    const md = '![diagram](./missing.png) and [text](./real.md)'

    expect(extractRelativeTargets(md)).toEqual(['./real.md'])
  })

  test('ignores links inside fenced code blocks', () => {
    const md = [
      'Real: [keep](./keep.md)',
      '',
      '```md',
      'Example: [drop](./drop.md)',
      '```',
      '',
      'Also real: [keep2](./keep2.md)',
    ].join('\n')

    expect(extractRelativeTargets(md)).toEqual(['./keep.md', './keep2.md'])
  })

  test('parses the angle-bracket form, which may contain parentheses', () => {
    // Regression: a bare-target regex splits `<...(720 x 250 px)...>` at the
    // inner `(`, producing a phantom relative link. The corpus has ~9 of these.
    const md = '![banner](<https://cdn.example.com/a_(720_x_250_px)-min.png>)'

    expect(extractRelativeTargets(md)).toEqual([])
  })

  test('tolerates an optional link title', () => {
    const md = '[titled](./target.md "Some Title")'

    expect(extractRelativeTargets(md)).toEqual(['./target.md'])
  })

  test('keeps the anchor attached to the target it was written on', () => {
    const md = '[deep](../guide.md#installation)'

    expect(extractRelativeTargets(md)).toEqual(['../guide.md#installation'])
  })

  // ===========================================================================
  // Inline code spans
  // ===========================================================================

  test('reads link syntax inside an inline code span as a SPECIMEN, not a link', () => {
    // `APP-PAGES-LLMS-003` documents the llms.txt bullet FORMAT by quoting its
    // markdown, so `url` is the specimen's placeholder and there is nothing to
    // point it at. A gate that demanded it resolve would have the criterion
    // reworded to route around the gate.
    const md = 'Each line follows `- [title](url): description` exactly.'

    expect(extractRelativeTargets(md)).toEqual([])
  })

  test('the image specimen of the same class is a specimen too', () => {
    // `APP-PAGES-MARKDOWN-045`, the sibling criterion.
    expect(extractRelativeTargets('an image is written `![alt](src)` inline')).toEqual([])
  })

  test('a code span suppresses only itself', () => {
    const md = '[a](p.md) then `[b](q.md)` then [c](r.md)'

    expect(extractRelativeTargets(md)).toEqual(['p.md', 'r.md'])
  })

  test('a doubled-backtick span may contain a single backtick', () => {
    // CommonMark: a run of N backticks is closed only by a run of exactly N.
    const md = '``a ` and [b](c.md)`` then [d](e.md)'

    expect(extractRelativeTargets(md)).toEqual(['e.md'])
  })

  test('an UNMATCHED backtick does not swallow the rest of the paragraph', () => {
    // The failure mode a naive `/`...`/` regex has: one stray backtick in prose
    // hides every link after it, and the gate goes quietly green.
    const md = 'lone ` backtick then [a](b.md)'

    expect(extractRelativeTargets(md)).toEqual(['b.md'])
  })

  test('recognises a tilde fence, and a fence longer than three', () => {
    const md = ['~~~', '[a](b.md)', '~~~', '', '````', '`[c](d.md)`', '````', '[e](f.md)'].join(
      '\n'
    )

    expect(extractRelativeTargets(md)).toEqual(['f.md'])
  })

  test('an inline span does not leak across a fence boundary', () => {
    // Blocks resolve before inline spans: a backtick left hanging above a fence
    // must not pair with one inside it.
    const md = ['stray ` here', '', '```md', '[a](b.md)', '```', '', '[c](d.md)'].join('\n')

    expect(extractRelativeTargets(md)).toEqual(['d.md'])
  })
})

// =============================================================================
// linkPathOf
// =============================================================================

describe('linkPathOf', () => {
  test('strips the anchor fragment', () => {
    expect(linkPathOf('../guide.md#installation')).toBe('../guide.md')
  })

  test('returns the whole target when there is no anchor', () => {
    expect(linkPathOf('./a/b.md')).toBe('./a/b.md')
  })

  test('returns null for a pure fragment, which has no path to resolve', () => {
    expect(linkPathOf('#section')).toBeNull()
  })
})

// =============================================================================
// linkAnchorOf
// =============================================================================

describe('linkAnchorOf', () => {
  test('returns the fragment of a path+anchor target', () => {
    expect(linkAnchorOf('../guide.md#installation')).toBe('installation')
  })

  test('returns the fragment of a same-page target', () => {
    expect(linkAnchorOf('#installation')).toBe('installation')
  })

  test('returns null when there is no fragment', () => {
    expect(linkAnchorOf('./a/b.md')).toBeNull()
  })

  test('returns null for a bare trailing hash, which points at no heading', () => {
    expect(linkAnchorOf('./a/b.md#')).toBeNull()
  })

  test('percent-decodes, because accented anchors are written both ways', () => {
    expect(linkAnchorOf('./a.md#r%C3%A9sum%C3%A9')).toBe('#résumé'.slice(1))
  })
})

// =============================================================================
// extractLinkTargets
// =============================================================================

describe('extractLinkTargets', () => {
  test('keeps the two non-relative in-repo forms the anchor check needs', () => {
    const md = ['[same](#section)', '[route](/en/docs/records-crud#fields)', '[rel](./a.md)'].join(
      '\n'
    )

    expect(extractLinkTargets(md)).toEqual(['#section', '/en/docs/records-crud#fields', './a.md'])
  })

  test('still drops external schemes and images', () => {
    const md = ['[web](https://example.com/a.md#x)', '![img](./a.png#y)'].join('\n')

    expect(extractLinkTargets(md)).toEqual([])
  })
})

// =============================================================================
// extractHeadingTexts
// =============================================================================

describe('extractHeadingTexts', () => {
  test('collects ATX headings in document order', () => {
    const md = ['# One', 'body', '### Three', '## Two'].join('\n')

    expect(extractHeadingTexts(md)).toEqual(['One', 'Three', 'Two'])
  })

  test('ignores a shell comment inside a fenced block', () => {
    const md = ['# Real', '', '```bash', '# Not a heading', '```'].join('\n')

    expect(extractHeadingTexts(md)).toEqual(['Real'])
  })

  test('strips optional closing hashes', () => {
    expect(extractHeadingTexts('## Closed ##')).toEqual(['Closed'])
  })

  test('requires a space after the hashes, so #hashtag prose is not a heading', () => {
    // `#### ` alone IS an empty ATX heading per CommonMark and is kept (it
    // slugifies to nothing and lands on the `heading-N` fallback); `#tag` with
    // no space is prose and must not enter the anchor set.
    expect(extractHeadingTexts('#### \n#not-a-heading')).toEqual([''])
  })

  test('KEEPS a heading made of inline code — the span is its text', () => {
    // Fences are blanked here; inline spans must NOT be. `## `code`` generates
    // the anchor `#code`, and the component reference pages are full of them.
    // Blanking the span deletes the heading and every link to it then fails:
    // 82 findings across 42 files, measured, when this used blankCodeSegments.
    expect(extractHeadingTexts('## `code`')).toEqual(['`code`'])
    expect(extractHeadingTexts('### Why a type over a `code` element')).toEqual([
      'Why a type over a `code` element',
    ])
  })
})

// =============================================================================
// forgeSlugify
// =============================================================================

describe('forgeSlugify', () => {
  test('does NOT collapse hyphen runs — the whole reason this exists', () => {
    // `Community & Support` renders as #community--support on GitHub.
    // An earlier draft collapsed the run and condemned 28 working links.
    expect(forgeSlugify('Community & Support')).toBe('community--support')
  })

  test('keeps accented letters, unlike the Sovrium renderer', () => {
    expect(forgeSlugify('Propriétés de base')).toBe('propriétés-de-base')
  })

  test('drops slashes without leaving a separator', () => {
    expect(forgeSlugify('Runner Stop/Start via Self-Shutdown')).toBe(
      'runner-stopstart-via-self-shutdown'
    )
  })

  test('drops a trailing parenthetical but keeps its words', () => {
    expect(forgeSlugify('Open issues (to revisit)')).toBe('open-issues-to-revisit')
  })
})

// =============================================================================
// headingAnchorIds
// =============================================================================

describe('headingAnchorIds', () => {
  test('forge: disambiguates repeated headings with -1, -2', () => {
    const ids = headingAnchorIds(['Notes', 'Notes', 'Notes'], 'forge')

    expect([...ids].sort()).toEqual(['notes', 'notes-1', 'notes-2'])
  })

  test('sovrium: collapses hyphen runs and strips non-ASCII', () => {
    const ids = headingAnchorIds(['Community & Support', 'Propriétés de base'], 'sovrium')

    expect(ids.has('community-support')).toBe(true)
    expect(ids.has('proprits-de-base')).toBe(true)
  })

  test('sovrium: falls back to heading-N for a heading that slugifies to nothing', () => {
    const ids = headingAnchorIds(['Intro', '!!!'], 'sovrium')

    expect(ids.has('heading-2')).toBe(true)
  })

  test('the two renderers genuinely disagree — that is why the check picks one', () => {
    const heading = ['A — B']

    expect([...headingAnchorIds(heading, 'forge')]).not.toEqual([
      ...headingAnchorIds(heading, 'sovrium'),
    ])
  })
})

// =============================================================================
// rendererFor
// =============================================================================

describe('rendererFor', () => {
  test('the in-binary manual is rendered by Sovrium markdown-it', () => {
    expect(rendererFor('src/docs/operations/gdpr-privacy.md')).toBe('sovrium')
    expect(rendererFor('src/domain/models/app/pages/seo-structured-data.docs.md')).toBe('sovrium')
  })

  test('a non-fragment markdown file under src/ is NOT the manual', () => {
    expect(rendererFor('src/admin/NOTES.md')).toBe('forge')
  })

  test('everything else is read on the forge', () => {
    expect(rendererFor('docs/architecture/naming-conventions.md')).toBe('forge')
    expect(rendererFor('README.md')).toBe('forge')
  })
})

// =============================================================================
// parseIgnoreList
// =============================================================================

describe('parseIgnoreList', () => {
  test('keeps pair lines and drops comments and blanks', () => {
    const text = [
      '# .docs-links-ignore header',
      '',
      '# justification for the first entry',
      'docs/a.md|./missing.md',
      '   ',
      '# justification for the second',
      'docs/b.md|../gone/x.md',
    ].join('\n')

    expect([...parseIgnoreList(text)].sort()).toEqual([
      'docs/a.md|./missing.md',
      'docs/b.md|../gone/x.md',
    ])
  })

  test('trims surrounding whitespace on a pair line', () => {
    expect([...parseIgnoreList('  docs/a.md|./b.md  ')]).toEqual(['docs/a.md|./b.md'])
  })

  test('an empty file ignores nothing', () => {
    expect(parseIgnoreList('').size).toBe(0)
  })
})

// =============================================================================
// findingKey
// =============================================================================

describe('findingKey', () => {
  test('serializes to the ignore-file pair form', () => {
    expect(findingKey({ source: 'docs/a.md', target: '../b.md' })).toBe('docs/a.md|../b.md')
  })
})

// =============================================================================
// formatFindings
// =============================================================================

describe('formatFindings', () => {
  test('reports a clean result', () => {
    expect(formatFindings([])).toBe('All relative markdown links and #anchors resolve (no drift).')
  })

  test('groups findings by source file and names the counts', () => {
    const report = formatFindings([
      { source: 'docs/b.md', target: './two.md' },
      { source: 'docs/a.md', target: './one.md' },
      { source: 'docs/b.md', target: './three.md' },
    ])

    expect(report).toContain('Broken markdown links: 3 in 2 file(s) (3 path, 0 anchor).')
    expect(report).toContain('docs/a.md')
    expect(report).toContain('-> ./one.md')
    // Sources sorted, so a precedes b.
    expect(report.indexOf('docs/a.md')).toBeLessThan(report.indexOf('docs/b.md'))
  })

  test('carries the verbatim remediation command, which the orchestrator surfaces', () => {
    const report = formatFindings([{ source: 'docs/a.md', target: './one.md' }])

    expect(report).toContain('bun run scripts/drift/check-docs-links.ts --list')
    expect(report).toContain('.docs-links-ignore')
  })
})
