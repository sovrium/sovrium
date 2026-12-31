/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the Domain Header Drift check.
 *
 * This check refuses exactly one shape — a hand-maintained `Domain:` field in
 * a spec's block comment — and its own docblock records the two blind spots
 * that let the sibling `Spec Count:` validator go inert over 42 files: case
 * sensitivity, and a window on how far into the file it looked. Both are
 * asserted here as CANARIES rather than as prose, because a regex regressing
 * to either shape is exactly the kind of failure that produces a green run
 * over a corpus the detector can no longer see.
 *
 * The corpus walk and its floor moved to the shared `walkSync` /
 * `assertFloor` kit during this pass; `walkSpecFiles` is exported so the
 * "unreadable corpus" half of that contract — the reason `walkSync` throws
 * instead of returning `[]` — is provable from this file without needing a
 * real broken checkout.
 */

import { describe, expect, test } from 'bun:test'
import { WalkError } from '../lib/drift/walk'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import {
  CANARIES,
  classify,
  findDomainHeaders,
  runDomainHeaderDrift,
  walkSpecFiles,
} from './check-domain-header-drift'

// =============================================================================
// The finding shape
// =============================================================================

describe('findDomainHeaders', () => {
  test('reports a declared `Domain:` field with its file, line and text', () => {
    const source = ['/**', ' * E2E Tests for records', ' *', ' * Domain: tables', ' */'].join('\n')
    const findings = findDomainHeaders('specs/tables/records.spec.ts', source)
    expect(findings).toEqual([
      { file: 'specs/tables/records.spec.ts', line: 4, text: '* Domain: tables' },
    ])
  })

  test('reports one finding per declared field, not per file', () => {
    const source = ['/**', ' * Domain: tables', ' */', '', '/**', ' * Domain: pages', ' */'].join(
      '\n'
    )
    expect(findDomainHeaders('f.spec.ts', source)).toHaveLength(2)
  })

  test('a file with no field reports nothing', () => {
    expect(findDomainHeaders('f.spec.ts', "test('X-001: works', () => {})")).toEqual([])
  })
})

// =============================================================================
// The canary set — both directions, and the documented false-positive shapes
// =============================================================================

describe('the canary set', () => {
  test('carries both directions', () => {
    // A set that only ever expects a finding cannot detect a classifier that
    // flags EVERYTHING, which is the other way this check could stop
    // discriminating.
    expect(CANARIES.some((canary) => canary.expect === 'flag')).toBe(true)
    expect(CANARIES.some((canary) => canary.expect === 'silent')).toBe(true)
  })

  test('every probe reaches the verdict it declares', () => {
    for (const canary of CANARIES) {
      expect(classify(canary.input)).toBe(canary.expect === 'flag')
    }
  })

  test('a lowercase `domain:` field is still caught', () => {
    // Pinned separately from the canary loop above: this is the exact hole
    // that left 36 `Spec count:` files unchecked in the sibling validator,
    // and reading it here names the regression rather than a probe index.
    expect(classify(['/**', ' * domain: records-api', ' */'].join('\n'))).toBe(true)
  })

  test('a field far from the top of the file is still caught', () => {
    const source = [...Array(80).fill(' * padding'), ' * Domain: pages', ' */'].join('\n')
    expect(classify(source)).toBe(true)
  })

  test('a `@domain:` tag is never mistaken for the deleted field', () => {
    // The tag is the machine-readable value the field duplicated, and it is
    // the one thing that MUST keep working — check-progress.ts requires it on
    // every @spec and @regression.
    const source =
      "test('TABLES-FIELD-001: creates a row', { tag: ['@spec', '@domain:tables'] }, async () => {})"
    expect(classify(source)).toBe(false)
  })

  test('a sentence merely discussing a domain is not a declaration', () => {
    const source = [
      '/**',
      ' * These specs cross the tables domain: a lookup field reads through a',
      ' * relationship, so the domain boundary is exercised on both sides.',
      ' */',
    ].join('\n')
    expect(classify(source)).toBe(false)
  })

  test('a different header field is not read as a `Domain:` declaration', () => {
    const source = ['/**', ' * Source: specs/api/analytics/pages.spec.ts', ' */'].join('\n')
    expect(classify(source)).toBe(false)
  })
})

// =============================================================================
// The walk — an unreadable corpus must throw, never report clean
// =============================================================================

describe('walkSpecFiles', () => {
  test('throws rather than returning an empty corpus when the root does not exist', () => {
    // This is the whole point of routing the walk through the shared
    // `walkSync`: a moved or mistyped `specs/` directory must not read as "no
    // Domain: headers found".
    expect(() => walkSpecFiles('/nonexistent-root-for-domain-header-drift-test')).toThrow(WalkError)
  })

  test('walks the real specs/ directory well past the floor', () => {
    expect(walkSpecFiles().length).toBeGreaterThan(700)
  })
})

// =============================================================================
// REGRESSION — the real repository
// =============================================================================

describe('runDomainHeaderDrift against the real repository', () => {
  test(
    'is clean — the field was deleted from every spec file',
    () => {
      const outcome = runDomainHeaderDrift()
      expect(outcome.ok).toBe(true)
      expect(outcome.report).toBe('')
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )
})
