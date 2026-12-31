/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the Spec Source Header Drift check.
 *
 * Unlike its `Spec Count:` neighbour, this field is a REFERENCE rather than a
 * derivable copy, so the check repairs it instead of refusing it: every
 * repository path named in a `Source:` header must resolve, as a file, a
 * directory, or a glob matching at least one thing. The first draft over-
 * matched a wildcard into a truncated, unresolvable path and under-matched a
 * multi-line header past its first line — both are pinned below as canaries,
 * because a check that stops discriminating on either shape goes green over
 * exactly the class of pointer it exists to catch.
 *
 * Both floors (the file walk and the path-reference extraction) moved to the
 * shared `walkSync` / `assertFloor` kit; `walkSpecFiles` is exported so the
 * "unreadable corpus throws" half of that contract is provable here.
 */

import { describe, expect, test } from 'bun:test'
import { WalkError } from '../lib/drift/walk'
import {
  CANARIES,
  classify,
  findSourcePaths,
  pathResolves,
  runSpecSourceHeaderDrift,
  walkSpecFiles,
} from './check-spec-source-header-drift'

// =============================================================================
// The finding shape
// =============================================================================

describe('findSourcePaths', () => {
  test('reports a path named under `Source:` with its file, line and path', () => {
    const source = ['/**', ' * E2E Tests for X', ' *', ' * Source: src/index.ts', ' */'].join('\n')
    const refs = findSourcePaths('specs/x.spec.ts', source)
    expect(refs).toEqual([{ file: 'specs/x.spec.ts', line: 4, path: 'src/index.ts' }])
  })

  test('reports every path on a CONTINUATION line of a multi-line `Source:` field', () => {
    const source = ['/**', ' * Source: src/a.ts,', ' *         src/b.ts', ' */'].join('\n')
    const refs = findSourcePaths('specs/x.spec.ts', source)
    expect(refs.map((ref) => ref.path)).toEqual(['src/a.ts', 'src/b.ts'])
  })

  test('stops reading paths once a different field opens', () => {
    const source = ['/**', ' * Source: src/a.ts', ' * Decision: see src/b.ts', ' */'].join('\n')
    const refs = findSourcePaths('specs/x.spec.ts', source)
    expect(refs.map((ref) => ref.path)).toEqual(['src/a.ts'])
  })

  test('strips a line-range suffix and a trailing symbol annotation', () => {
    const source = ['/**', ' * Source: src/index.ts:12-40 (`start`)', ' */'].join('\n')
    const refs = findSourcePaths('specs/x.spec.ts', source)
    expect(refs.map((ref) => ref.path)).toEqual(['src/index.ts'])
  })

  test('a header with no `Source:` field reports nothing', () => {
    expect(findSourcePaths('specs/x.spec.ts', "test('X-001: works', () => {})")).toEqual([])
  })
})

// =============================================================================
// pathResolves — literal paths and globs
// =============================================================================

describe('pathResolves', () => {
  test('a real file resolves', () => {
    expect(pathResolves('src/index.ts')).toBe(true)
  })

  test('a path that does not exist does not resolve', () => {
    expect(pathResolves('src/does/not/exist-at-all.ts')).toBe(false)
  })

  test('a glob matching at least one file resolves', () => {
    expect(pathResolves('src/domain/models/app/*.ts')).toBe(true)
  })

  test('a glob matching nothing does not resolve', () => {
    expect(pathResolves('src/domain/no-such-family-*.ts')).toBe(false)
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

  test('a `specs/` path is never checked for existence', () => {
    // That class records where a spec was meant to live, not a pointer to
    // another artifact — checking it is mostly false positives.
    const source = ['/**', ' * Source: specs/app/analytics/no-such-file.spec.ts', ' */'].join('\n')
    expect(classify(source)).toBe(false)
  })
})

// =============================================================================
// The walk — an unreadable corpus must throw, never report clean
// =============================================================================

describe('walkSpecFiles', () => {
  test('throws rather than returning an empty corpus when the root does not exist', () => {
    expect(() => walkSpecFiles('/nonexistent-root-for-spec-source-header-drift-test')).toThrow(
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

describe('runSpecSourceHeaderDrift against the real repository', () => {
  test('every currently-broken pointer is either resolved or already baselined', () => {
    const outcome = runSpecSourceHeaderDrift()
    expect(outcome.ok).toBe(true)
    expect(outcome.report).toBe('')
  })
})
