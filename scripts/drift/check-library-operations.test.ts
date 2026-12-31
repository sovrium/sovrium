/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  LIBRARY_GENERATOR_VERSION,
  pinnedProviders,
  sha256,
  type SourceManifest,
} from '../lib/library-sources'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import {
  auditOperationSet,
  digestFindings,
  evaluateLibraryOperations,
  offlineFindings,
  skippedReasons,
} from './check-library-operations'

const set = (operations: readonly unknown[], extra: Readonly<Record<string, unknown>> = {}) => ({
  format: 1,
  provider: 'acme',
  title: 'Acme',
  docsUrl: 'https://docs.example.com',
  source: {
    fetchedOn: '2026-09-24',
    licence: [],
    files: [{ url: 'https://example.com/openapi.json', sha256: 'b'.repeat(64) }],
  },
  groups: { things: operations.map((operation) => (operation as { name: string }).name) },
  operations,
  ...extra,
})

const rulesOf = (value: unknown): readonly string[] => [
  ...new Set(auditOperationSet('acme', value).findings.map((finding) => finding.rule)),
]

const ok = { name: 'list-things', method: 'GET', path: '/things', summary: 'List things' }

describe('auditOperationSet', () => {
  test('a healthy set passes, and an unstated licence is reported, not failed', () => {
    const audit = auditOperationSet('acme', set([ok]))
    expect(audit.findings).toEqual([])
    expect(audit.unlicensed).toBe(true)
    expect(audit.operations).toBe(1)
  })

  test('any key outside the functional-fact allow-list is vendor prose', () => {
    expect(rulesOf(set([{ ...ok, description: 'x' }]))).toEqual(['vendor-prose'])
    expect(rulesOf(set([ok], { examples: [] }))).toEqual(['vendor-prose'])
    expect(
      rulesOf(
        set([
          {
            ...ok,
            params: { q: { in: 'query', type: 'array', items: { type: 'string', example: 'x' } } },
          },
        ])
      )
    ).toEqual(['vendor-prose'])
  })

  test('a summary is one line, one sentence, at most 120 characters', () => {
    expect(rulesOf(set([{ ...ok, summary: 'x'.repeat(121) }]))).toContain('vendor-prose')
    expect(rulesOf(set([{ ...ok, summary: 'Lists. Things.\nMore.' }]))).toContain('vendor-prose')
    expect(rulesOf(set([{ ...ok, summary: 'List things, e.g. widgets. Paginated' }]))).toEqual([])
  })

  test('the connection rules apply to the whole set', () => {
    expect(rulesOf(set([ok, ok]))).toContain('decodes')
    expect(rulesOf(set([{ ...ok, path: '/things/{id}' }]))).toContain('decodes')
    expect(rulesOf(set([{ ...ok, method: 'OPTIONS' }]))).toContain('decodes')
    expect(rulesOf({ operations: 'nope' })).toEqual(['decodes'])
  })

  test('groups and operations agree', () => {
    expect(rulesOf({ ...set([ok]), groups: {} })).toContain('decodes')
    expect(rulesOf({ ...set([ok]), groups: { things: ['list-things', 'ghost'] } })).toContain(
      'decodes'
    )
  })

  test('provenance is demanded', () => {
    expect(rulesOf({ ...set([ok]), docsUrl: 'http://docs.example.com' })).toEqual(['provenance'])
    expect(
      rulesOf({ ...set([ok]), source: { fetchedOn: '2026-09-24', licence: [], files: [] } })
    ).toEqual(['provenance'])
  })
})

describe('digestFindings', () => {
  test('a set edited by hand, or never recorded, is a finding', () => {
    expect(digestFindings('acme', '{}\n', sha256('{}\n'))).toEqual([])
    expect(digestFindings('acme', '{"a":1}\n', sha256('{}\n'))).toHaveLength(1)
    expect(digestFindings('acme', '{}\n', undefined)).toHaveLength(1)
  })
})

describe('offlineFindings', () => {
  const file = { url: 'https://example.com/openapi.json', sha256: 'b'.repeat(64) }
  const manifest: SourceManifest = {
    provider: 'acme',
    fetchedOn: '2026-09-24',
    files: [{ ...file, file: 'openapi.json', bytes: 1 }],
    licence: [],
  }
  const source = {
    fetchedOn: '2026-09-24',
    licence: [],
    files: [file],
    generator: LIBRARY_GENERATOR_VERSION,
    overrides: 'digest',
  }
  const count = (patch: Readonly<Record<string, unknown>>) =>
    offlineFindings('acme', { source: { ...source, ...patch } }, manifest, 'digest').length

  test('holds a set whose source is not here to its manifest, overrides and generator', () => {
    expect(count({})).toBe(0)
    expect(count({ files: [{ ...file, sha256: 'c'.repeat(64) }] })).toBe(1)
    expect(count({ fetchedOn: '2026-09-25' })).toBe(1)
    expect(count({ generator: LIBRARY_GENERATOR_VERSION + 1 })).toBe(1)
    expect(count({ overrides: 'other' })).toBe(1)
  })
})

describe('skippedReasons', () => {
  test('names each set that was not regenerated, under its reason', () => {
    expect(skippedReasons([])).toBe('')
    expect(
      skippedReasons([
        { provider: 'acme', retrieval: 'no-pinned-address' },
        { provider: 'beta', retrieval: 'fetched-at-build' },
        { provider: 'gamma', retrieval: 'no-pinned-address' },
      ])
    ).toBe('beta (source not fetched), acme, gamma (no public address serves the pinned source)')
  })
})

describe('the shipped operation sets', () => {
  test(
    'pass the gate, and the census walks every set the loader names',
    async () => {
      const { outcome, providers, operations, notRegenerated } = await evaluateLibraryOperations()
      expect(outcome.report).toBe('')
      expect(outcome.ok).toBe(true)
      const { OPERATION_PROVIDERS } = await import('@/library/manifest/operations')
      expect(providers).toBe(OPERATION_PROVIDERS.length)
      expect(operations).toBeGreaterThan(1000)
      expect(pinnedProviders()).toEqual(expect.arrayContaining([...notRegenerated]))
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )
})
