/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the Spec Count Header Drift check.
 *
 * Two blind spots a header detector can have — case sensitivity, and a window
 * on the first 50 lines — are asserted here as canaries, since a regex with
 * either reports a clean surface over files it cannot read.
 *
 * The `walkSpecFiles` export exists so the "unreadable corpus throws" half of
 * that contract is provable without a real broken checkout.
 */

import { describe, expect, test } from 'bun:test'
import { WalkError } from '../lib/drift/walk'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import {
  CANARIES,
  classify,
  findSpecCountHeaders,
  runSpecCountHeaderDrift,
  walkSpecFiles,
} from './check-spec-count-header-drift'

// =============================================================================
// The finding shape
// =============================================================================

describe('findSpecCountHeaders', () => {
  test('reports a declared `Spec Count:` field with its file, line and text', () => {
    const source = ['/**', ' * E2E Tests for records', ' *', ' * Spec Count: 4', ' */'].join('\n')
    const findings = findSpecCountHeaders('specs/tables/records.spec.ts', source)
    expect(findings).toEqual([
      { file: 'specs/tables/records.spec.ts', line: 4, text: '* Spec Count: 4' },
    ])
  })

  test('reports one finding per declared field, not per file', () => {
    const source = ['/**', ' * Spec Count: 3', ' */', '', '/**', ' * Spec Count: 1', ' */'].join(
      '\n'
    )
    expect(findSpecCountHeaders('f.spec.ts', source)).toHaveLength(2)
  })

  test('a file with no field reports nothing', () => {
    expect(findSpecCountHeaders('f.spec.ts', "test('X-001: works', () => {})")).toEqual([])
  })
})

// =============================================================================
// The canary set — both directions, and the documented false-positive shapes
// =============================================================================

describe('the canary set', () => {
  test('carries both directions', () => {
    expect(CANARIES.some((canary) => canary.expect === 'flag')).toBe(true)
    expect(CANARIES.some((canary) => canary.expect === 'silent')).toBe(true)
  })

  test('every probe reaches the verdict it declares', () => {
    for (const canary of CANARIES) {
      expect(classify(canary.input)).toBe(canary.expect === 'flag')
    }
  })

  test('a lowercase `spec count:` field is still caught', () => {
    // The hole that left 36 files unchecked and 13 of them drifted, one by 9.
    expect(classify(['/**', ' * Spec count: 9 (@spec) + 1 (@regression)', ' */'].join('\n'))).toBe(
      true
    )
  })

  test('a field far from the top of the file is still caught', () => {
    const source = [...Array(80).fill(' * padding'), ' * Spec Count: 18', ' */'].join('\n')
    expect(classify(source)).toBe(true)
  })

  test('a sentence reasoning about counts is not a declaration', () => {
    // Four spec files legitimately argue about @spec counts in prose; a text
    // scan that could not tell an argument from a field would make this check
    // unusable.
    const source = [
      '/**',
      ' *   run (K=1 chosen because total @spec count is 10, well within the',
      ' *   budget). Net: no change to the spec count of any sibling file.',
      ' */',
    ].join('\n')
    expect(classify(source)).toBe(false)
  })

  test('a string literal inside a test body is not a declaration', () => {
    const source = [
      "test('ADMIN-X-001: reports the header', async () => {",
      "  expect(banner).toBe('* Spec Count: 4')",
      '})',
    ].join('\n')
    expect(classify(source)).toBe(false)
  })

  test('a different header field is not read as a `Spec Count:` declaration', () => {
    const source = ['/**', ' * Source: specs/api/records.spec.ts', ' */'].join('\n')
    expect(classify(source)).toBe(false)
  })
})

// =============================================================================
// The walk — an unreadable corpus must throw, never report clean
// =============================================================================

describe('walkSpecFiles', () => {
  test('throws rather than returning an empty corpus when the root does not exist', () => {
    expect(() => walkSpecFiles('/nonexistent-root-for-spec-count-header-drift-test')).toThrow(
      WalkError
    )
  })

  test('walks the real specs/ directory well past the floor', () => {
    expect(walkSpecFiles().length).toBeGreaterThan(700)
  })
})

// =============================================================================
// REGRESSION — the real repository
// =============================================================================

describe('runSpecCountHeaderDrift against the real repository', () => {
  test(
    'is clean — no spec file declares the field',
    () => {
      const outcome = runSpecCountHeaderDrift()
      expect(outcome.ok).toBe(true)
      expect(outcome.report).toBe('')
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )
})
