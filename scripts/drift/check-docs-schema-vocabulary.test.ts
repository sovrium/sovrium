/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema, SchemaAST } from 'effect'
import {
  extractCitedTypeValues,
  extractExampleTypeValues,
  extractSchemaVocabulary,
  findingKey,
  flattenUnionMembers,
  formatFindings,
  parseIgnoreList,
} from './check-docs-schema-vocabulary'

/** The string literals `flattenUnionMembers` reaches, sorted. */
const literals = (ast: SchemaAST.AST): string[] =>
  flattenUnionMembers(ast)
    .filter((m): m is SchemaAST.Literal => SchemaAST.isLiteral(m))
    .map((m) => String(m.literal))
    .sort()

/** The `type:` values cited in a markdown document's config fences. */
const values = (markdown: string): string[] =>
  extractCitedTypeValues(markdown).map((citation) => citation.value)

// =============================================================================
// flattenUnionMembers
// =============================================================================

describe('flattenUnionMembers', () => {
  test('returns a lone literal as a single member', () => {
    expect(literals(Schema.Literal('rating').ast)).toEqual(['rating'])
  })

  test('flattens a flat union of literals', () => {
    expect(literals(Schema.Literals(['date', 'time', 'datetime']).ast)).toEqual([
      'date',
      'datetime',
      'time',
    ])
  })

  test('flattens a NESTED union', () => {
    // Regression, and the reason recursion exists: `Schema.optional(X)` nests a
    // literal union inside an `| undefined` union. A one-level flatten silently
    // drops every member, and each dropped member becomes a FALSE drift report
    // against the docs that legitimately cite it.
    const nested = Schema.Union([Schema.Literals(['website', 'article']), Schema.Undefined])

    expect(literals(nested.ast)).toEqual(['article', 'website'])
  })

  test('unwraps a refinement to reach the literal underneath', () => {
    const refined = Schema.Literal('code').pipe(Schema.annotate({ title: 'Code' }))

    expect(literals(refined.ast)).toEqual(['code'])
  })

  test('surfaces an open string member rather than hiding it', () => {
    const open = Schema.Union([Schema.Literal('article'), Schema.String])

    expect(flattenUnionMembers(open.ast).some((m) => SchemaAST.isString(m))).toBe(true)
  })
})

// =============================================================================
// extractExampleTypeValues
// =============================================================================

describe('extractExampleTypeValues', () => {
  test('reads the `type` of each object in an `examples` annotation', () => {
    // The ONLY route to the values behind an open-string discriminant:
    // PrimaryKeySchema.type is `Schema.String`, so `auto-increment` / `uuid` /
    // `composite` exist solely in its examples.
    const schema = Schema.Struct({
      type: Schema.String,
      field: Schema.optional(Schema.String),
      fields: Schema.optional(Schema.Array(Schema.String)),
    }).pipe(
      Schema.annotate({
        examples: [
          { type: 'auto-increment', field: 'id' },
          { type: 'uuid', field: 'id' },
          { type: 'composite', fields: ['a', 'b'] },
        ],
      })
    )

    expect([...extractExampleTypeValues(schema.ast)].sort()).toEqual([
      'auto-increment',
      'composite',
      'uuid',
    ])
  })

  test('ignores examples that carry no string `type`', () => {
    const schema = Schema.Struct({
      name: Schema.String,
      type: Schema.optional(Schema.Finite),
    }).pipe(Schema.annotate({ examples: [{ name: 'x' }, { name: 'y', type: 42 }] }))

    expect(extractExampleTypeValues(schema.ast)).toEqual([])
  })

  test('returns nothing for a node without annotations', () => {
    expect(extractExampleTypeValues(Schema.String.ast)).toEqual([])
  })
})

// =============================================================================
// extractSchemaVocabulary
// =============================================================================

describe('extractSchemaVocabulary', () => {
  test('collects literals from a `type` discriminant', () => {
    // `Schema.Finite`, not bare `Schema.Number`: the real `rating.max` is a
    // CHECKED node (`Schema.Int` + range checks), so a checked sibling is the
    // faithful fixture — and it proves the extractor walks past a refinement
    // rather than only past a bare keyword.
    const schema = Schema.Struct({ type: Schema.Literal('rating'), max: Schema.Finite })

    expect(extractSchemaVocabulary(schema.ast).vocabulary).toEqual(['rating'])
  })

  test('collects from every branch of a discriminated union', () => {
    const schema = Schema.Union([
      Schema.Struct({ type: Schema.Literal('integer') }),
      Schema.Struct({ type: Schema.Literal('currency') }),
    ])

    expect(extractSchemaVocabulary(schema.ast).vocabulary).toEqual(['currency', 'integer'])
  })

  test('descends into nested structs and arrays', () => {
    const schema = Schema.Struct({
      pages: Schema.Array(
        Schema.Struct({
          components: Schema.Array(Schema.Struct({ type: Schema.Literal('table') })),
        })
      ),
    })

    expect(extractSchemaVocabulary(schema.ast).vocabulary).toEqual(['table'])
  })

  test('reaches through an optional nested union', () => {
    const schema = Schema.Struct({
      meta: Schema.optional(Schema.Struct({ type: Schema.optional(Schema.Literal('article')) })),
    })

    expect(extractSchemaVocabulary(schema.ast).vocabulary).toEqual(['article'])
  })

  test('reaches through Schema.suspend', () => {
    // Page components nest recursively; without forcing the thunk the walk stops
    // at the first recursive boundary and loses every nested component type.
    interface Node {
      readonly type: 'container'
      readonly children?: readonly Node[]
    }
    const NodeSchema: Schema.Schema<Node> = Schema.suspend(() =>
      Schema.Struct({
        type: Schema.Literal('container'),
        children: Schema.optional(Schema.Array(NodeSchema)),
      })
    )

    expect(extractSchemaVocabulary(NodeSchema.ast).vocabulary).toContain('container')
  })

  test('counts an open-string discriminant instead of treating it as a literal', () => {
    const schema = Schema.Struct({ type: Schema.String })

    const { vocabulary, openDiscriminantSites } = extractSchemaVocabulary(schema.ast)

    expect(vocabulary).toEqual([])
    expect(openDiscriminantSites).toBe(1)
  })

  test('ignores literals bound to properties other than `type`', () => {
    // Only the `type:` discriminant is the config vocabulary. Harvesting every
    // literal in the tree is what would make this check noise.
    const schema = Schema.Struct({
      type: Schema.Literal('select'),
      direction: Schema.Literals(['asc', 'desc']),
    })

    expect(extractSchemaVocabulary(schema.ast).vocabulary).toEqual(['select'])
  })
})

// =============================================================================
// extractCitedTypeValues
// =============================================================================

describe('extractCitedTypeValues', () => {
  test('reads an unquoted YAML value', () => {
    const md = ['```yaml', 'components:', '  - type: table', '```'].join('\n')

    expect(values(md)).toEqual(['table'])
  })

  test('reads a quoted TypeScript value', () => {
    const md = ['```typescript', "{ type: 'rating', max: 5 }", '```'].join('\n')

    expect(values(md)).toEqual(['rating'])
  })

  test('scans only config fences', () => {
    // A `json` fence is JSON Schema or an API payload, and a `bash` fence is a
    // shell command; neither carries Sovrium config, and scanning them was the
    // difference between 10 unknowns and 7 on the first real run.
    const md = [
      '```json',
      '{ "type": "object" }',
      '```',
      '```bash',
      'curl --type foo',
      '```',
      '```yaml',
      'type: rating',
      '```',
    ].join('\n')

    expect(values(md)).toEqual(['rating'])
  })

  test('does not match a property merely ending in `type`', () => {
    const md = ['```yaml', 'contentType: application/json', 'mimeType: text/csv', '```'].join('\n')

    expect(values(md)).toEqual([])
  })

  test('collects every citation in a document, including repeats', () => {
    const md = [
      '```yaml',
      'fields:',
      '  - type: integer',
      '  - type: currency',
      '```',
      'prose with `type: ignored` inline',
      '```yml',
      'type: integer',
      '```',
    ].join('\n')

    expect(values(md)).toEqual(['integer', 'currency', 'integer'])
  })

  test('keeps the citation text for the report, normalized to the assignment', () => {
    // The leading list dash and indentation are boundary, not citation: the
    // report shows `type: dataTable`, which is what a reader greps for.
    const md = ['```yaml', '      - type: dataTable', '```'].join('\n')

    expect(extractCitedTypeValues(md)[0]?.citation).toBe('type: dataTable')
  })

  test('returns nothing for a document with no fences', () => {
    expect(values('Just prose about a `type:` value.')).toEqual([])
  })
})

// =============================================================================
// parseIgnoreList / findingKey
// =============================================================================

describe('parseIgnoreList', () => {
  test('keeps pair lines and drops comments and blanks', () => {
    const text = [
      '# header',
      '',
      '# justification',
      'src/docs/guides/languages.md|h1',
      '   ',
      'src/docs/operations/languages.md|h1',
    ].join('\n')

    expect([...parseIgnoreList(text)].sort()).toEqual([
      'src/docs/guides/languages.md|h1',
      'src/docs/operations/languages.md|h1',
    ])
  })

  test('an empty file ignores nothing', () => {
    expect(parseIgnoreList('').size).toBe(0)
  })
})

describe('findingKey', () => {
  test('serializes to the ignore-file pair form', () => {
    expect(
      findingKey({
        source: 'src/docs/guides/x.md',
        value: 'dataTable',
        citation: 'type: dataTable',
      })
    ).toBe('src/docs/guides/x.md|dataTable')
  })
})

// =============================================================================
// formatFindings
// =============================================================================

describe('formatFindings', () => {
  test('reports a clean result', () => {
    expect(formatFindings([])).toBe(
      'Every documented `type:` value exists in AppSchema (no drift).'
    )
  })

  test('groups findings by source file and shows the citation as written', () => {
    const report = formatFindings([
      { source: 'docs/b.md', value: 'dataTable', citation: 'type: dataTable' },
      { source: 'docs/a.md', value: 'agents', citation: 'type: agents' },
    ])

    expect(report).toContain('Documented `type:` values AppSchema does not accept: 2 in 2 file(s).')
    expect(report).toContain('-> dataTable')
    expect(report).toContain('as written: "type: dataTable"')
    // Sources sorted, so a precedes b.
    expect(report.indexOf('docs/a.md')).toBeLessThan(report.indexOf('docs/b.md'))
  })

  test('deduplicates repeated citations of the same value in one file', () => {
    const report = formatFindings([
      { source: 'docs/a.md', value: 'dataTable', citation: 'type: dataTable' },
      { source: 'docs/a.md', value: 'dataTable', citation: 'type: dataTable' },
    ])

    expect(report.match(/-> dataTable/g)).toHaveLength(1)
  })

  test('carries the verbatim remediation commands, which the orchestrator surfaces', () => {
    const report = formatFindings([
      { source: 'docs/a.md', value: 'dataTable', citation: 'type: dataTable' },
    ])

    expect(report).toContain('bun run scripts/drift/check-docs-schema-vocabulary.ts --list')
    expect(report).toContain('bun run scripts/drift/check-docs-schema-vocabulary.ts --vocabulary')
    expect(report).toContain('.docs-schema-vocabulary-ignore')
  })
})
