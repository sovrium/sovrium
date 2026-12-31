/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { runCanaries } from './canaries'
import {
  classifyMode,
  HELD_AT_ZERO,
  MODE_CANARIES,
  ownerOf,
  publishableReport,
  zeroRuleProblems,
} from './public-content-publishable'
import { RULE_IDS, type RuleId } from './public-content-rules'

const found = (rule: RuleId, path: string, lines: readonly number[] = [3]) =>
  new Map([[rule, new Map([[path, lines]])]])
/** Every rule not on the list keeps a row, so only the case under test speaks. */
const OTHERS = Object.fromEntries(
  RULE_IDS.filter((rule) => !HELD_AT_ZERO.has(rule)).map((rule) => [rule, { 'x.md': 1 }])
)

describe('rules held at zero', () => {
  test('a finding fails even when the baseline has a row for it', () => {
    const problems = zeroRuleProblems(found('home-path', 'docs/a.md'), {
      ...OTHERS,
      'home-path': { 'docs/a.md': 1 },
    })
    expect(problems).toEqual([
      '  home-path: docs/a.md (line 3)',
      '  home-path: the baseline tolerates 1 file(s)',
    ])
  })

  test('a rule that reached zero is asked for, and nothing else is said', () => {
    const held = new Set(RULE_IDS.filter((rule) => rule !== 'private-link'))
    expect(zeroRuleProblems(new Map(), {}, held)).toEqual([
      '  private-link reached zero: add it to HELD_AT_ZERO, so it stays there.',
    ])
    expect(zeroRuleProblems(new Map(), OTHERS)).toEqual([])
  })
})

describe('publishable', () => {
  test('is an empty tree under an empty baseline', () => {
    expect(publishableReport(new Map(), {})).toEqual([])
    expect(publishableReport(new Map(), { 'private-link': {} })).toEqual([])
  })

  test('names every remaining file under its owner, never the text', () => {
    const report = publishableReport(found('private-host', 'LICENSE.md', [132]), {}).join('\n')
    expect(report).toContain('NOT publishable: 1 finding(s) in 1 file(s).')
    expect(report).toContain(
      '  the maintainer (licence text)\n    LICENSE.md (line 132)  [private-host]'
    )
  })

  test('sends each tree to the agent that owns it', () => {
    expect(ownerOf('src/domain/x.ts')).toContain('spec-implementer')
    expect(ownerOf('src/cli/commands/start.docs.md')).toBe('product-specs-architect')
    expect(ownerOf('src/admin/design/README.md')).toBe('product-surface-pilot')
    expect(ownerOf('specs/tables/a.spec.ts')).toBe('product-specs-architect')
    expect(ownerOf('specs/fixtures/server.ts')).toBe('repo-toolchain-architect')
    expect(ownerOf('.claude/agents/x.md')).toBe('agent-maintainer')
    expect(ownerOf('desktop/src-tauri/src/x.rs')).toBe('repo-toolchain-architect')
    expect(ownerOf('scripts/lib/x.ts')).toBe('repo-toolchain-architect')
  })
})

test('both modes pass their canaries, and a mode that never refuses does not', () => {
  expect(() => runCanaries('modes', MODE_CANARIES, classifyMode)).not.toThrow()
  expect(() => runCanaries('modes', MODE_CANARIES, () => false)).toThrow('canary FAILED')
  expect(() => runCanaries('modes', MODE_CANARIES, () => true)).toThrow('canary FAILED')
})
