/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { RETIRED_VOCABULARY, retiredPattern } from '../lib/drift/retired-vocabulary'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import {
  collectCorpus,
  countComponentLiterals,
  findRetired,
  retiredSpellingRecords,
  runPartVocabulary,
  yamlFences,
} from './check-part-vocabulary'

describe('Part Vocabulary', () => {
  test('the retired set holds the role utilities, none replaced by another retired one', () => {
    const tokens = new Set(RETIRED_VOCABULARY.map((row) => row.token))
    expect(RETIRED_VOCABULARY.map((row) => row.token)).toContain('text-foreground-muted')
    expect(RETIRED_VOCABULARY.every((row) => row.kind === 'utility')).toBe(true)
    expect(tokens.size).toBe(RETIRED_VOCABULARY.length)
    expect(RETIRED_VOCABULARY.filter((row) => tokens.has(row.replacement))).toEqual([])
  })

  test(
    'green on the tree: no retired spelling survives in the authored corpus',
    () => {
      expect(runPartVocabulary().ok).toBe(true)
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test(
    'the corpus reads the eight trees, fences only from the stories',
    () => {
      const files = collectCorpus().map((c) => c.file)
      for (const prefix of [
        'src/templates/',
        'src/library/',
        'specs/',
        'src/admin/config/',
        'src/skills/',
      ]) {
        expect(files.some((f) => f.startsWith(prefix))).toBe(true)
      }
      expect(files.some((f) => f.startsWith('docs/user-stories/'))).toBe(true)
      // The upgrade notes name the old spellings on purpose, and only they are left out.
      const records = retiredSpellingRecords()
      expect(records[0]).toBe('src/docs/guides/upgrade-rollback.md')
      expect(records.length).toBeGreaterThan(2)
      for (const record of records) expect(files).not.toContain(record)
      expect(files.some((f) => f.startsWith('src/docs/'))).toBe(true)
      expect(yamlFences('prose type: drawer\n```yaml\ntype: drawer\n```\nmore')).toBe(
        'type: drawer\n'
      )
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test('a filled retired set catches each kind, and only whole tokens', () => {
    const corpus = [
      { file: 'a.yaml', text: "type: empty-state\nclassName: 'md:text-foreground-muted px-2'" },
      { file: 'b.ts', text: "{ type: 'empty-state-x', className: 'text-foreground-muted-2' }" },
      { file: 'c.yaml', text: 'components:\n  drawer:\n    size: md' },
    ]
    const found = findRetired(corpus, [
      { kind: 'component', token: 'empty-state', replacement: 'empty' },
      { kind: 'utility', token: 'text-foreground-muted', replacement: 'text-muted-foreground' },
      { kind: 'part', token: 'drawer', replacement: 'sheet' },
      { kind: 'variant', token: 'md', replacement: 'default' },
    ])
    expect(found.map((f) => `${f.file}:${f.line}:${f.row.token}`)).toEqual([
      'a.yaml:1:empty-state',
      'a.yaml:2:text-foreground-muted',
      'c.yaml:2:drawer',
      'c.yaml:3:md',
    ])
    expect(
      retiredPattern({ kind: 'utility', token: 'bg-x', replacement: 'bg-y' }).test('hover:bg-x')
    ).toBe(true)
  })

  test('component literals are counted only when they are literals', () => {
    const corpus = [{ file: 'a', text: "type: button\ntype: 'text'\ntype: string" }]
    expect(countComponentLiterals(corpus, new Set(['button', 'text']))).toBe(2)
  })

  test('a JSON page sidecar is read like TS: `"type": "x"` is a component literal', () => {
    const corpus = [
      { file: 'p.page.json', text: '{\n  "type": "empty-state",\n  "type": "text"\n}' },
    ]
    expect(countComponentLiterals(corpus, new Set(['empty-state', 'text']))).toBe(2)
    const found = findRetired(corpus, [
      { kind: 'component', token: 'empty-state', replacement: 'empty' },
    ])
    expect(found.map((f) => `${f.file}:${f.line}`)).toEqual(['p.page.json:2'])
  })
})
