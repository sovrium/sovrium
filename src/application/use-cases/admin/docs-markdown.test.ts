/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The projection's tests, which are mostly about what it REFUSES.
 *
 * Every failure mode of a documentation generator is silent: an unresolved
 * directive that renders an empty table, a directive expanded inside a code
 * sample that was teaching the syntax, a table cut without saying so. None of
 * them throws and all of them publish a page that reads as finished, so the
 * assertions here are that each one is loud instead.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { schemaOptionTreeFor } from '@/domain/models/app/design/schema-option-tree'
import { astOf } from '@/domain/models/app/design/type-introspection'
import { LlmsSchema } from '@/domain/models/app/llms/llms'
import { detailsBlockRefusal } from './docs-details-blocks'
import {
  expandDirectives as expandRendering,
  renderArticle as renderArticleRendering,
  renderBehaviour,
  renderOptionTable,
} from './docs-markdown'
import {
  EmptyDocsDirectiveError,
  MalformedDocsDetailsError,
  UnknownDocsDirectiveError,
} from './docs-rendering'
import type { DirectiveRegistry, DocsArticleInput } from './docs-markdown'
import type { Rendering } from './docs-rendering'
import type { SchemaNode } from '@/domain/models/app/design/type-introspection'

/** The rendered text, or a line naming the refusal, so an expectation of text fails loudly. */
const valueOf = (outcome: Rendering<string, unknown>): string =>
  outcome.ok ? outcome.value : `refused: ${String(outcome.error)}`

/** The refusal, or `undefined` when the render succeeded. */
const refusalOf = (outcome: Rendering<string, unknown>): unknown =>
  outcome.ok ? undefined : outcome.error

const expandDirectives = (body: string, registry: DirectiveRegistry): string =>
  valueOf(expandRendering(body, registry))

const renderArticle = (input: DocsArticleInput): string => valueOf(renderArticleRendering(input))

const LLMS = astOf(LlmsSchema) as SchemaNode
const REGISTRY = { Llms: LLMS }

/** A schema with a nested key, so a grouped block has something to group. */
const NestedSchema = Schema.Struct({
  flag: Schema.optional(Schema.Boolean.pipe(Schema.annotate({ description: 'A flag.' }))),
  nested: Schema.optional(
    Schema.Struct({
      inner: Schema.optional(
        Schema.Literals(['a', 'b']).pipe(
          Schema.annotate({
            description: 'Which one.',
            defaultNote: 'a',
            howTo: 'Prefer `b` when the caller streams.',
          })
        )
      ),
      other: Schema.optional(Schema.String),
    })
  ),
})

/** A cell whose content would split the row if it were not escaped. */
const HostileSchema = Schema.Struct({
  piped: Schema.optional(
    Schema.String.pipe(Schema.annotate({ description: 'Accepts `a | b`, or a back\\slash.' }))
  ),
})

describe('renderOptionTable', () => {
  test('renders one table of the keys that draw a single row', () => {
    const markdown = renderOptionTable(schemaOptionTreeFor(LLMS))
    const lines = markdown.split('\n')

    expect(lines[0]).toBe('| Path | Kind | Values | Default | Description |')
    // A header, a separator and one row per `Llms` option (five).
    expect(lines).toHaveLength(7)
    expect(markdown).toContain('| `enabled` | boolean |')
    expect(markdown).not.toContain('###')
  })

  test('puts a defaultNote in the Default column', () => {
    const markdown = renderOptionTable(schemaOptionTreeFor(LLMS))
    const row = markdown.split('\n').find((line) => line.startsWith('| `full`'))
    expect(row).toBe(
      '| `full` | boolean |  | true | Serve /llms-full.txt with concatenated bodies |'
    )
  })

  /**
   * A heading exists to be skipped; a one-row block has nothing behind it.
   *
   * The alternative — a heading per top-level key — renders a four-option
   * schema as four headed one-row tables, which is the worst output this
   * function can produce and the reason the split exists.
   */
  test('gives an EXPANDING key its own heading and a leaf key none', () => {
    const markdown = renderOptionTable(schemaOptionTreeFor(astOf(NestedSchema) as SchemaNode))
    expect(markdown).toContain('### `nested`')
    expect(markdown).not.toContain('### `flag`')
    expect(markdown.indexOf('| `flag`')).toBeLessThan(markdown.indexOf('### `nested`'))
    expect(markdown).toContain('| `nested.inner` | enum | `a`, `b` | a | Which one. |')
  })

  test('lists howTo under its table rather than as a sixth column', () => {
    const markdown = renderOptionTable(schemaOptionTreeFor(astOf(NestedSchema) as SchemaNode))
    expect(markdown.split('\n')[0]?.split('|')).toHaveLength(7)
    expect(markdown).toContain('- `nested.inner` — Prefer `b` when the caller streams.')
  })

  test('marks a depth-cut row in the Kind column, leaving the path copy-pasteable', () => {
    const markdown = renderOptionTable(
      schemaOptionTreeFor(astOf(NestedSchema) as SchemaNode, { depth: 1 })
    )
    expect(markdown).toContain('| `nested` | object (truncated) |')
  })

  test('says so when the row cap fires', () => {
    const markdown = renderOptionTable(schemaOptionTreeFor(LLMS, { rowCap: 2 }))
    expect(markdown).toContain('_Cut at 2 options; the schema declares more._')
    expect(renderOptionTable(schemaOptionTreeFor(LLMS))).not.toContain('_Cut at')
  })

  test('escapes a cell that would otherwise split the row', () => {
    const markdown = renderOptionTable(schemaOptionTreeFor(astOf(HostileSchema) as SchemaNode))
    const row = markdown.split('\n').find((line) => line.startsWith('| `piped`')) ?? ''
    // Counted on UNESCAPED pipes only — `\|` is a literal to GFM, so a naive
    // `split('|')` measures the hazard rather than the row.
    expect(row.match(/(?<!\\)\|/g)).toHaveLength(6)
    expect(row).toContain('a \\| b')
    expect(row).toContain('back\\\\slash')
  })

  test('answers an empty string for a tree with no rows', () => {
    expect(renderOptionTable({ items: [], groups: [], capped: false })).toBe('')
  })
})

describe('expandDirectives', () => {
  test('replaces a directive with the schema’s own table', () => {
    const expanded = expandDirectives(
      ['Intro.', '', '<!-- sovrium:options Llms -->', '', 'Outro.'].join('\n'),
      REGISTRY
    )
    expect(expanded).toContain('| Path | Kind | Values | Default | Description |')
    expect(expanded).toContain('| `enabled` | boolean |')
    expect(expanded).toContain('Intro.')
    expect(expanded).toContain('Outro.')
    expect(expanded).not.toContain('sovrium:options')
  })

  test('honours depth and rowCap written on the directive', () => {
    expect(expandDirectives('<!-- sovrium:options Llms rowCap=1 -->', REGISTRY)).toContain(
      '_Cut at 1 options'
    )
    const deep = { Nested: astOf(NestedSchema) as SchemaNode }
    expect(expandDirectives('<!-- sovrium:options Nested depth=1 -->', deep)).toContain(
      '(truncated)'
    )
  })

  /**
   * The refusal is the point: both fallbacks publish a page that reads as
   * finished. An empty table says the schema has no options; a directive left
   * in place says nothing where a table was promised.
   */
  test('REFUSES an identifier the registry does not hold, naming the ones it does', () => {
    const refusal = refusalOf(expandRendering('<!-- sovrium:options Lmms -->', REGISTRY))
    expect(refusal).toBeInstanceOf(UnknownDocsDirectiveError)
    expect(String(refusal)).toContain('Lmms')
    expect(String(refusal)).toContain('Llms')
  })

  /**
   * An array-rooted schema is the case this catches, and it is not rare:
   * `RedirectsSchema` is `Schema.Array(RedirectSchema)`, so a fragment naming
   * the plural gets silence where it wanted the element's four options.
   */
  test('REFUSES a directive whose schema publishes no options', () => {
    const arrayRoot = { Redirects: astOf(Schema.Array(NestedSchema)) as SchemaNode }
    const refusal = refusalOf(expandRendering('<!-- sovrium:options Redirects -->', arrayRoot))
    expect(refusal).toBeInstanceOf(EmptyDocsDirectiveError)
    expect(String(refusal)).toContain('Arrays')
    expect(String(refusal)).toContain('element schema')
  })

  test('REFUSES rather than expanding to nothing when the registry is empty', () => {
    expect(refusalOf(expandRendering('<!-- sovrium:options Llms -->', {}))).toBeInstanceOf(
      UnknownDocsDirectiveError
    )
  })

  /**
   * A fragment documenting the directive syntax must be able to SHOW it.
   *
   * The failure this prevents is the example turning into the thing it was
   * explaining — and, for an unknown identifier inside a fence, a build that
   * refuses a page for a line that was never a directive.
   */
  test('leaves a directive inside a fenced block alone', () => {
    const body = ['```markdown', '<!-- sovrium:options Llms -->', '```'].join('\n')
    expect(expandDirectives(body, REGISTRY)).toBe(body)
    const unknown = ['```', '<!-- sovrium:options Nope -->', '```'].join('\n')
    expect(expandDirectives(unknown, REGISTRY)).toBe(unknown)
  })

  /**
   * Fences nest by RUN LENGTH, which a boolean toggle cannot express.
   *
   * A four-backtick block containing a three-backtick one is the ordinary way
   * to show a fenced example; a toggle closes on the inner run and expands
   * everything after it.
   */
  test('closes a fence only on a run of the same character, at least as long', () => {
    const body = [
      '````markdown',
      '```',
      '<!-- sovrium:options Llms -->',
      '```',
      '````',
      '<!-- sovrium:options Llms -->',
    ].join('\n')
    const expanded = expandDirectives(body, REGISTRY)
    expect(expanded.split('sovrium:options')).toHaveLength(2)
    expect(expanded).toContain('| `enabled` | boolean |')
  })

  test('leaves a body with no directive byte-identical', () => {
    const body = '# Title\n\nSome prose with an <!-- ordinary --> comment.\n'
    expect(expandDirectives(body, REGISTRY)).toBe(body)
  })
})

/**
 * A `:::details` block folds an edge case on a rendered page, and nowhere
 * else: every raw output prints it as written, so a reader of the text loses
 * nothing. The manual's only job is to keep the lines and refuse the shapes a
 * page would fold wrongly.
 */
describe(':::details blocks', () => {
  const block = [
    'Prose before.',
    '',
    ':::details Why is my "export" empty?',
    'Only rows you can read.',
    '',
    '<!-- sovrium:options Llms -->',
    ':::',
    '',
    'Prose after.',
  ]

  test('keeps the block lines verbatim and still expands a directive inside it', () => {
    const expanded = expandDirectives(block.join('\n'), REGISTRY)
    expect(expanded).toContain(':::details Why is my "export" empty?\nOnly rows you can read.')
    expect(expanded).toContain('| `enabled` | boolean |')
    expect(expanded).not.toContain('sovrium:options')
    expect(expanded.split('\n').filter((line) => line === ':::')).toHaveLength(1)
  })

  test('a block body with no directive is byte-identical after expansion', () => {
    const body = ':::details\nNothing to expand.\n:::\n'
    expect(expandDirectives(body, REGISTRY)).toBe(body)
  })

  test('accepts closed blocks, and one shown inside a fence', () => {
    expect(detailsBlockRefusal(block.join('\n'), 'a.docs.md')).toBeUndefined()
    const taught = ['```markdown', ':::details Summary', '```', 'After.'].join('\n')
    expect(detailsBlockRefusal(taught, 'a.docs.md')).toBeUndefined()
  })

  test('REFUSES an unclosed block, naming the fragment and the opening line', () => {
    const refusal = detailsBlockRefusal('Intro.\n\n:::details Edge case\nBody.\n', 'x.docs.md')
    expect(refusal).toBeInstanceOf(MalformedDocsDetailsError)
    expect(refusal?.reason).toBe('unclosed')
    expect(refusal?.line).toBe(3)
    expect(String(refusal)).toContain('x.docs.md')
  })

  test('REFUSES a block opened inside another, naming the inner line', () => {
    const body = [':::details Outer', 'Body.', ':::details Inner', 'Deep.', ':::', ':::'].join('\n')
    const refusal = detailsBlockRefusal(body, 'y.docs.md')
    expect(refusal?.reason).toBe('nested')
    expect(refusal?.line).toBe(3)
    expect(String(refusal)).toContain('y.docs.md')
  })
})

describe('renderBehaviour', () => {
  test('groups criteria under their story’s title', () => {
    expect(
      renderBehaviour([
        {
          id: 'US-A',
          title: 'Advanced tables',
          criteria: ['Foreign keys resolve', 'Views filter'],
        },
        { id: 'US-B', title: 'Forms', criteria: ['A required field blocks submit'] },
      ])
    ).toBe(
      [
        '## Behaviour',
        '',
        '### Advanced tables',
        '',
        '- Foreign keys resolve',
        '- Views filter',
        '',
        '### Forms',
        '',
        '- A required field blocks submit',
      ].join('\n')
    )
  })

  test('renders NOTHING rather than an empty heading', () => {
    expect(renderBehaviour([])).toBe('')
    expect(renderBehaviour([{ id: 'US-A', title: 'Empty', criteria: [] }])).toBe('')
  })
})

describe('renderArticle', () => {
  test('composes the heading, the summary, the expanded body and the behaviour', () => {
    const markdown = renderArticle({
      title: 'LLMs.txt',
      description: 'How the generated routes are configured.',
      body: 'Prose.\n\n<!-- sovrium:options Llms -->\n',
      registry: REGISTRY,
      behaviour: [{ id: 'US-LLMS', title: 'Routes', criteria: ['The route is served'] }],
    })

    expect(markdown.startsWith('# LLMs.txt\n')).toBe(true)
    expect(markdown).toContain('> How the generated routes are configured.')
    expect(markdown).toContain('| `enabled` | boolean |')
    expect(markdown.indexOf('## Behaviour')).toBeGreaterThan(markdown.indexOf('| `enabled`'))
    expect(markdown.endsWith('- The route is served\n')).toBe(true)
  })

  test('omits the blockquote and the Behaviour section when there is nothing to put there', () => {
    const markdown = renderArticle({ title: 'Bare', body: 'Just prose.' })
    expect(markdown).toBe('# Bare\n\nJust prose.\n')
  })

  /**
   * The same input renders the same bytes, twice.
   *
   * The manual is byte-gated in the binary (`Generated Assets Drift`), so a
   * renderer whose output depends on map iteration order or on a memo being
   * warm fails the build on a commit that changed nothing.
   */
  test('is deterministic across repeated renders', () => {
    const input = {
      title: 'LLMs.txt',
      body: '<!-- sovrium:options Llms -->',
      registry: REGISTRY,
      behaviour: [{ id: 'US-LLMS', title: 'Routes', criteria: ['a', 'b'] }],
    }
    expect(renderArticle(input)).toBe(renderArticle(input))
  })
})
