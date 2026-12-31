/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  HOME,
  countDefinitions,
  evaluateDefinitions,
  findDefinitions,
  runCanonicalJsonDefinition,
} from './check-canonical-json-definition'

const HOME_TEXT = 'export const canonicalJson = (v: unknown): string => ""\n'

describe('countDefinitions', () => {
  test('a const, a let, a function at any depth; never an import, re-export or call', () => {
    expect(
      countDefinitions({
        path: 'src/x.ts',
        text:
          "import { canonicalJson as c } from './a'\nexport { canonicalJson } from './a'\n" +
          'const canonicalJson = 1\nfunction f() { function canonicalJson() {} let x = canonicalJson }\n' +
          'c(canonicalJsonBytes)',
      })
    ).toBe(2)
  })
})

describe('evaluateDefinitions', () => {
  test('the home alone passes', () => {
    expect(evaluateDefinitions(findDefinitions([{ path: HOME, text: HOME_TEXT }]), []).ok).toBe(
      true
    )
  })

  test('a second copy fails and names the file and the import to use', () => {
    const outcome = evaluateDefinitions(
      findDefinitions([
        { path: HOME, text: HOME_TEXT },
        { path: 'src/presentation/api/z.ts', text: 'const canonicalJson = 1' },
      ]),
      []
    )
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('src/presentation/api/z.ts')
    expect(outcome.report).toContain('@/domain/kernel/format/canonical-json')
  })

  test('a frozen copy passes; a drained row is stale; a missing home fails', () => {
    const copy = findDefinitions([
      { path: HOME, text: HOME_TEXT },
      { path: 'src/a.ts', text: 'const canonicalJson = 1' },
    ])
    expect(evaluateDefinitions(copy, [{ path: 'src/a.ts' }]).ok).toBe(true)
    const stale = evaluateDefinitions(findDefinitions([{ path: HOME, text: HOME_TEXT }]), [
      { path: 'src/a.ts' },
    ])
    expect(stale.ok).toBe(false)
    expect(stale.report).toContain('--update-baseline')
    expect(evaluateDefinitions(new Map(), []).report).toContain('not once')
  })
})

test('the real tree matches its baseline', () => {
  expect(runCanonicalJsonDefinition().ok).toBe(true)
})
