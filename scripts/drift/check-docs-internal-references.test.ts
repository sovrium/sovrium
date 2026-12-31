/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { runCanaries } from '../lib/drift/canaries'
import {
  DOCS_INTERNAL_REFERENCE_CANARIES,
  evaluateDocsInternalReferences,
  hasProseLeak,
} from './check-docs-internal-references'

describe('hasProseLeak', () => {
  test('the canary set holds against the shared predicate', () => {
    expect(() => runCanaries('test', DOCS_INTERNAL_REFERENCE_CANARIES, hasProseLeak)).not.toThrow()
  })

  test('a spec id in an article is a leak', () => {
    expect(
      hasProseLeak({ path: 'src/docs/guides/a.md', text: 'Covered by APP-PAGES-SEO-001.\n' })
    ).toBe(true)
  })

  test('a provider name is not a leak', () => {
    expect(
      hasProseLeak({
        path: 'src/cli/commands/library.docs.md',
        text: 'Install `connection/qonto` to sync transactions.\n',
      })
    ).toBe(false)
  })
})

describe('evaluateDocsInternalReferences', () => {
  test('a clean tree passes with its count', () => {
    expect(evaluateDocsInternalReferences({ files: ['a.md', 'b.md'], leaks: [] })).toEqual({
      ok: true,
      report: 'Docs Internal Reference Drift: 2 public-prose file(s), no internal reference.',
    })
  })

  test('a leak fails and names the file and line', () => {
    const leak = 'src/docs/guides/a.md:3: [internal-reference] See DEC-001.'
    const outcome = evaluateDocsInternalReferences({
      files: ['src/docs/guides/a.md'],
      leaks: [leak],
    })
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain(leak)
    expect(outcome.report).toContain('no exemption list')
  })
})
