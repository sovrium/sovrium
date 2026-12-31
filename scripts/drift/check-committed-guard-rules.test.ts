/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import {
  brokenRules,
  judgeCommands,
  runCommittedGuardRules,
  workflowCommands,
} from './check-committed-guard-rules'

const WAIT = 'while ! test -f done.txt; do sleep 5; done'

describe('Committed Guard Rules', () => {
  test(
    'the committed tree is clean',
    async () => {
      const outcome = await runCommittedGuardRules()
      expect(outcome.report).toContain('No committed file breaks a rule')
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test('names the rule a piece of shell breaks', () => {
    expect(brokenRules(WAIT)).toEqual(['wait-loop'])
    expect(brokenRules('SOVRIUM_FULL_REGRESSION=1 bun test:e2e:regression')).toEqual(['e2e-scope'])
    expect(brokenRules('bun run gates:lane')).toEqual([])
  })

  test('reads every run step of a workflow under its name', () => {
    const workflow = {
      jobs: { a: { steps: [{ name: 'One', run: 'echo 1' }, { uses: 'x' }, { run: 'echo 2' }] } },
    }
    expect(workflowCommands('w.yml', workflow)).toEqual([
      { file: 'w.yml', step: 'One', text: 'echo 1' },
      { file: 'w.yml', step: '', text: 'echo 2' },
    ])
  })

  test('an allowance excuses its own step and rule, nothing else', () => {
    const allowed = [{ rule: 'wait-loop', file: 'w.yml', step: 'One', why: 'x' }] as const
    const one = { file: 'w.yml', step: 'One', text: WAIT }
    expect(judgeCommands([one], allowed).findings).toEqual([])
    expect(judgeCommands([one, { ...one, step: 'Two' }], allowed).findings).toHaveLength(1)
  })

  test('an allowance that excuses nothing is a finding', () => {
    const allowed = [{ rule: 'wait-loop', file: 'w.yml', step: 'One', why: 'x' }] as const
    expect(judgeCommands([], allowed).findings[0]).toContain('excuses nothing')
  })
})
