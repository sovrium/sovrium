/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { formatCensus } from './rule-proposals'
import type { RuleProposal } from '../../eslint/rule-proposals'

/** A fixture row: the formatting is tested apart from whatever the live list holds. */
const FIXTURE: RuleProposal = {
  rule: 'sovrium/example-proposal',
  files: ['src/**/*.ts'],
  ignores: [],
  finding: 'An example finding the rule would close.',
  flipWith: 'the change that fixes its last site',
  flipInto: 'eslint/example.config.ts',
  measuredAtLanding: '7 sites',
}

describe('rule-proposals census report', () => {
  test('names every rule, its count and what flips it, and caps sites unless --all', () => {
    const sites = Array.from({ length: 7 }, (_, i) => `src/x.ts:${i + 1}`)
    const short = formatCensus([{ proposal: FIXTURE, sites }], false)
    expect(short).toContain('1 proposed rule(s)')
    expect(short).toContain(`${FIXTURE.rule}  7 site(s)`)
    expect(short).toContain(`flips with ${FIXTURE.flipWith} into ${FIXTURE.flipInto}`)
    expect(short).toContain(FIXTURE.finding)
    expect(short).toContain('src/x.ts:5')
    expect(short).toContain('… and 2 more (--all)')
    expect(short).not.toContain('src/x.ts:6')
    const full = formatCensus([{ proposal: FIXTURE, sites }], true)
    expect(full).toContain('src/x.ts:7')
    expect(full).not.toContain('more (--all)')
  })

  test('an empty census says plainly that no proposal is pending', () => {
    const report = formatCensus([], false)
    expect(report).toContain('no rule proposals pending')
    expect(report).not.toContain('proposed rule(s)')
    expect(report).toContain('eslint/rule-proposals.ts')
  })
})
