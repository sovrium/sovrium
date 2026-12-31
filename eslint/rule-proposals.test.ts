/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { RULE_PROPOSALS } from './rule-proposals'
import proposalsConfig, { proposalBlock } from './rule-proposals.config'
import { sovriumPlugin } from './rules/plugin'
import type { Linter } from 'eslint'

/**
 * The proposals ratchet: a proposal is registered, scoped and owned —
 * and NOT enabled by the real config, because a rule that is both is a flip
 * that forgot to delete its row (and the census would preview a rule already
 * failing builds).
 */
describe('rule proposals', () => {
  test('every proposal names a registered sovrium rule', () => {
    const registered = Object.keys(sovriumPlugin.rules ?? {})
    const unknown = RULE_PROPOSALS.filter(
      (row) => !registered.includes(row.rule.replace(/^sovrium\//, ''))
    )
    expect(unknown).toEqual([])
  })

  test('every row has a scope, a finding, a flip condition and a destination', () => {
    const bad = RULE_PROPOSALS.filter(
      (row) =>
        row.files.length === 0 ||
        row.finding.length < 10 ||
        row.flipWith.length < 10 ||
        !row.flipInto.startsWith('eslint/')
    )
    expect(bad).toEqual([])
  })

  test('no proposal is enabled by eslint.config.ts with its proposed options', async () => {
    const { default: configs } = (await import('../eslint.config')) as {
      default: readonly Linter.Config[]
    }
    const live = RULE_PROPOSALS.filter((row) =>
      configs.some((block) => {
        const setting = block.rules?.[row.rule]
        if (setting === undefined || setting === 'off' || setting === 0) return false
        // The sanitize proposal is an OPTION on an enforced rule: it is live only
        // once the real block carries that option.
        if (row.options === undefined) return true
        return (
          JSON.stringify(Array.isArray(setting) ? setting.slice(1) : []) ===
          JSON.stringify(row.options)
        )
      })
    )
    expect(live.map((row) => row.rule)).toEqual([])
  })

  test('the census config lints each proposal at warn, with its options, over its own scope', () => {
    for (const proposal of RULE_PROPOSALS) {
      const block = proposalBlock(proposal)
      expect(block.files).toEqual([...proposal.files])
      expect(block.rules?.[proposal.rule]).toEqual(['warn', ...(proposal.options ?? [])])
    }
    expect(proposalsConfig).toHaveLength(RULE_PROPOSALS.length + 1)
  })
})
