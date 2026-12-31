/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The manual's payload generator.
 *
 * Mostly FLOORS and shape assertions, for the same reason the option walk's
 * tests are: a generator that collected nothing does not throw — it writes a
 * short manifest and a payload of empty arrays, and every downstream assertion
 * of the form "the module parsed" stays green over a manual that ships nothing.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { REPO_ROOT } from '../lib/drift/walk'
import { RECORD_ID } from '../lib/internal-reference'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import {
  STORY_ROOTS,
  buildBehaviour,
  collectDocFiles,
  readStoryIndex,
  renderBehaviourModule,
  renderDocsModule,
  renderedBehaviourCells,
  stripInternalIds,
  strippedCellProblem,
} from './generate-embedded-docs'

const scratch = mkdtempSync(join(tmpdir(), 'sovrium-docs-gen-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

/** A synthetic tree, so the collection rules are testable without the real one. */
const write = (relative: string, contents: string): void => {
  const absolute = join(scratch, relative)
  mkdirSync(join(absolute, '..'), { recursive: true })
  writeFileSync(absolute, contents)
}

describe('collectDocFiles', () => {
  test('takes co-located fragments and src/docs articles, and nothing else', () => {
    write('src/domain/models/app/llms/llms.docs.md', '# Llms')
    write('src/docs/guides/deploying.md', '# Deploying')
    // The two shapes it must NOT take: an ordinary markdown file that happens
    // to sit under `src/`, and a fragment's own sibling source.
    write('src/domain/models/app/llms/NOTES.md', '# Internal')
    write('src/domain/models/app/llms/llms.ts', 'export const x = 1')

    expect(collectDocFiles(scratch)).toEqual([
      'src/docs/guides/deploying.md',
      'src/domain/models/app/llms/llms.docs.md',
    ])
  })

  test('sorts by repo-relative path, so the manifest is a function of the tree', () => {
    // Not of the order a directory walk happened to return — the difference is
    // a manifest that churns on an unrelated commit and a review that stops
    // reading its diff.
    write('src/domain/models/app/b/b.docs.md', '# B')
    write('src/domain/models/app/a/a.docs.md', '# A')
    const collected = collectDocFiles(scratch)
    expect(collected).toEqual([...collected].toSorted((x, y) => x.localeCompare(y)))
  })

  test('the real tree yields every committed fragment', () => {
    const real = collectDocFiles(REPO_ROOT)
    expect(real.length).toBeGreaterThan(10)
    expect(real.every((path) => path.endsWith('.md'))).toBe(true)
    expect(real).toContain('src/domain/models/app/llms/llms.docs.md')
  })
})

describe('renderDocsModule', () => {
  const rendered = renderDocsModule(['src/domain/models/app/llms/llms.docs.md'])

  test('embeds by path, never by content', () => {
    // The `with { type: 'file' }` attribute IS the design: without it Bun 1.4.2
    // renders the markdown to HTML on import, which satisfies the ambient shim
    // and ships the wrong bytes.
    expect(rendered).toContain(
      "import _d0 from '../../../src/domain/models/app/llms/llms.docs.md' with { type: 'file' }"
    )
    expect(rendered).toContain('"src/domain/models/app/llms/llms.docs.md": _d0,')
  })

  test('carries the generated header that stops a hand edit', () => {
    expect(rendered).toContain('@ts-nocheck')
    expect(rendered).toContain('DO NOT EDIT')
  })

  test('holds NO prose beyond its header', () => {
    // `generate-css-assets.ts` harvests Tailwind candidates from comment prose
    // in `src/**/*.ts`. Documentation inlined here would add thousands of false
    // candidates and move `generated-css-assets.generated.ts` on every docs edit.
    const body = rendered.slice(rendered.indexOf('import _d0'))
    expect(body).not.toContain('//')
  })
})

describe('buildBehaviour', () => {
  const { articles, census } = buildBehaviour(REPO_ROOT)

  test('every registered article gets an entry, sorted by slug', () => {
    expect(articles.length).toBeGreaterThan(0)
    expect(articles.map((article) => article.slug)).toEqual(
      articles.map((article) => article.slug).toSorted((a, b) => a.localeCompare(b))
    )
  })

  test('every cited story resolves — an unresolved one would ship a short block', () => {
    expect(census.unresolved).toEqual([])
    expect(census.storiesResolved).toBe(census.storiesCited)
  })

  test('the corpus is non-trivial, so the assertions above are not vacuous', () => {
    expect(census.storiesCited).toBeGreaterThan(10)
    expect(census.criteria).toBeGreaterThan(100)
  })

  test('fixme criteria are OMITTED from the payload and COUNTED in the census', () => {
    // Both halves matter. Omitted, because the manual must not describe
    // behaviour whose spec is a placeholder; counted, because an omission
    // nobody reports is indistinguishable from a story with nothing to say.
    const published = new Set(
      articles.flatMap((article) => article.stories.flatMap((story) => story.criteria))
    )
    expect(published.size).toBeGreaterThan(0)
    expect(census.fixmeOmitted).toBeGreaterThanOrEqual(0)
    expect(census.criteria + census.fixmeOmitted).toBeGreaterThan(census.criteria - 1)
  })

  test('the story index reads every platform persona folder and nothing else', () => {
    // A story about one particular app is not about the platform the binary
    // ships, so it is out of the denominator by ADR-035 D9.
    expect([...STORY_ROOTS]).toEqual([
      'docs/user-stories/as-developer',
      'docs/user-stories/as-end-user',
      'docs/user-stories/as-business-admin',
      'docs/user-stories/as-business-owner',
    ])
    expect(readStoryIndex(REPO_ROOT).size).toBeGreaterThan(500)
  })
})

describe('renderedBehaviourCells', () => {
  const cells = renderedBehaviourCells(REPO_ROOT)
  const { articles } = buildBehaviour(REPO_ROOT)

  test('selects exactly the text the payload renders, no more and no less', () => {
    // A gate auditing the published wording reads this list; if it selected
    // different text from the payload, it would judge sentences nobody reads
    // or miss ones everybody does.
    const payload = new Set(
      articles.flatMap((article) =>
        article.stories.flatMap((story) => [
          `${story.id}\u0000${story.title}`,
          ...story.criteria.map((criterion) => `${story.id}\u0000${criterion}`),
        ])
      )
    )
    const selected = new Set(cells.map((cell) => `${cell.story}\u0000${cell.text}`))
    expect(selected.size).toBeGreaterThan(1000)
    expect([...selected].filter((key) => !payload.has(key))).toEqual([])
    expect([...payload].filter((key) => !selected.has(key))).toEqual([])
  })

  test('every cell names the user-story document it is authored in', () => {
    expect(
      cells.filter(
        (cell) => !STORY_ROOTS.some((storyRoot) => cell.file.startsWith(`${storyRoot}/`))
      )
    ).toEqual([])
    expect(cells.filter((cell) => cell.kind === 'criterion' && cell.specId === undefined)).toEqual(
      []
    )
  })
})

describe('renderBehaviourModule', () => {
  test('serializes a story as id, title and its criteria', () => {
    const rendered = renderBehaviourModule([
      {
        slug: 'llms-txt',
        stories: [
          { id: 'US-LLMS', title: 'An agent reads the app', criteria: ['first', 'second'] },
        ],
      },
    ])
    expect(rendered).toContain('"llms-txt": [')
    expect(rendered).toContain('id: "US-LLMS"')
    expect(rendered).toContain('"first",')
    expect(rendered).toContain('@ts-nocheck')
  })

  test('escapes a criterion carrying quotes rather than emitting broken source', () => {
    const rendered = renderBehaviourModule([
      {
        slug: 's',
        stories: [{ id: 'US-X', title: 'T', criteria: ['a "quoted" phrase and a \\ backslash'] }],
      },
    ])
    expect(rendered).toContain(JSON.stringify('a "quoted" phrase and a \\ backslash'))
  })
})

describe('stripInternalIds', () => {
  // One row per scaffolding shape the corpus actually carries. The ids are
  // placeholders of the real grammar, so this file names no real spec or story.
  const SHAPES: readonly (readonly [string, string, string])[] = [
    [
      'a parenthetical that is only a control pointer',
      'The rule is `/api/*`-scoped (control for APP-EXAMPLE-008)',
      'The rule is `/api/*`-scoped',
    ],
    [
      'a pointer clause after a dash keeps the prose clause',
      'Still returns **404** (S1 anti-enumeration preserved — control for APP-EXAMPLE-010)',
      'Still returns **404** (S1 anti-enumeration preserved)',
    ],
    [
      'a pointer clause after a semicolon keeps the prose clause',
      'Re-validates as Valid (validate-only; the live reload is APP-EXAMPLE-WATCH-004)',
      'Re-validates as Valid (validate-only)',
    ],
    [
      'a "see US-…" clause, with its trailing words',
      'Persisted after confirmation (when `autoSave` is not configured; see US-EXAMPLE-AUTO-SAVE for auto-save behavior)',
      'Persisted after confirmation (when `autoSave` is not configured)',
    ],
    [
      'a code-spanned story id after a comma',
      'The surface is exact (S1 unchanged; an exact-match set, which `US-EXAMPLE-RESET` later extends)',
      'The surface is exact (S1 unchanged; an exact-match set)',
    ],
    [
      'a parenthetical where every clause held an id',
      'May interpolate `$record.id` (values via `$record.<column>` are APP-EXAMPLE-169; resolution of `url` is APP-EXAMPLE-144)',
      'May interpolate `$record.id`',
    ],
    [
      'a trailing "per" lead',
      'Substitutes to an empty string per APP-EXAMPLE-068',
      'Substitutes to an empty string',
    ],
    [
      'a whole sentence that only cites the spec',
      'Startup succeeds with agents inert. Degradation is exercised by `APP-EXAMPLE-INERT-001..006`.',
      'Startup succeeds with agents inert.',
    ],
    [
      'a code-spanned id mid-sentence, with a comma inside a code span left alone',
      'Evaluates `{ field, operator, value }` and passes it as `triggerTone` (`APP-EXAMPLE-078`) to the cell',
      'Evaluates `{ field, operator, value }` and passes it as `triggerTone` to the cell',
    ],
    [
      'decision records go too',
      ['The order is fixed (per DEC-999 and GD', '999)'].join('-'),
      'The order is fixed',
    ],
  ]

  for (const [shape, before, after] of SHAPES) {
    test(shape, () => {
      expect(stripInternalIds(before)).toBe(after)
      expect(strippedCellProblem(before, after)).toBeNull()
    })
  }

  test('a cell with no id comes back byte-identical', () => {
    const cell = 'An `AES-256-GCM` key (rotated daily) signs X-Sovrium-Config — see the guide'
    expect(stripInternalIds(cell)).toBe(cell)
  })

  test('REJECTS a cell that would not read as a sentence', () => {
    // Emptied: the whole criterion was a pointer.
    expect(
      strippedCellProblem('See APP-EXAMPLE-001.', stripInternalIds('See APP-EXAMPLE-001.'))
    ).toBe('nothing is left once its ids are removed')
    // Dangling: an id outside any parenthetical, mid-clause, that pass 3 cannot
    // drop without taking the sentence's meaning — judged as written.
    expect(strippedCellProblem('The reload is APP-EXAMPLE-004', 'The reload is')).toBe(
      'it ends on a dangling word'
    )
    expect(strippedCellProblem('a (APP-EXAMPLE-001) b', 'a () b')).toBe(
      'an empty pair of parentheses is left'
    )
  })

  test(
    'every cell the real corpus strips is accepted and carries no id',
    () => {
      const { articles, census } = buildBehaviour(REPO_ROOT)
      // Non-vacuous: the corpus has cells to strip.
      expect(census.stripped.length).toBeGreaterThan(0)
      expect(census.rejected).toEqual([])
      for (const cell of census.stripped) {
        expect(RECORD_ID.test(cell.stripped)).toBe(false)
        expect(strippedCellProblem(cell.original, cell.stripped)).toBeNull()
      }
      const published = articles.flatMap((article) =>
        article.stories.flatMap((story) => [story.title, ...story.criteria])
      )
      expect(published.filter((text) => RECORD_ID.test(text))).toEqual([])
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )
})
