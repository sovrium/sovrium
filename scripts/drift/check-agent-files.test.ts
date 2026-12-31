/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { agentFindings, listOf, runAgentFiles } from './check-agent-files'

const skills = new Map([
  ['a-skill', true],
  ['typed', false],
])

describe('Agent Files', () => {
  test('the committed agents resolve', () => {
    expect(runAgentFiles().ok).toBe(true)
  })

  test('reads a list and a comma-separated line alike', () => {
    expect(listOf('Read, Bash')).toEqual(['Read', 'Bash'])
    expect(listOf(['Read', 'Bash'])).toEqual(['Read', 'Bash'])
    expect(listOf(undefined)).toEqual([])
  })

  test.each([
    ['a name that is not the file', { name: 'other' }, 'is not its file name'],
    ['no name', {}, 'is not its file name'],
    ['a skill that is not there', { name: 'x', skills: ['gone'] }, 'does not hold'],
    ['a user-only skill', { name: 'x', skills: ['typed'] }, 'never preloaded'],
    ['a repeated tool', { name: 'x', tools: 'Read, Read' }, 'twice'],
  ])('%s is a finding', (_case, data, message) => {
    const findings = agentFindings({ file: 'x', data }, skills)
    expect(findings).toHaveLength(1)
    expect(findings[0]).toContain(message)
  })

  test('a sound agent is silent', () => {
    expect(
      agentFindings({ file: 'x', data: { name: 'x', tools: 'Read', skills: ['a-skill'] } }, skills)
    ).toEqual([])
  })
})
