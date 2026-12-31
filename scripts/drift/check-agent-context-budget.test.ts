/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  CANARIES,
  CORE_SKILL,
  FAMILIES,
  PORTABLE_INIT_CRITERION,
  SOURCE_CANARIES,
  byteLength,
  formatTable,
  measure,
  overTarget,
  portableBrief,
  portableInitShipped,
  runAgentContextBudget,
  type Baseline,
} from './check-agent-context-budget'

const TARGETS: Baseline['targets'] = {
  brief: 2048,
  pointer: 199,
  skill: 4096,
  agent: 4096,
  toolsList: 4096,
  promptsList: 4096,
  perChange: 10_240,
}

describe('measure', () => {
  test('counts UTF-8 bytes, not characters', () => {
    expect(byteLength('abc')).toBe(3)
    expect(byteLength('é')).toBe(2)
  })

  test('the real tree yields every family and the core skill', () => {
    const census = measure()
    const families = new Set(census.readings.map((r) => r.family))
    expect([...families].toSorted()).toEqual([...FAMILIES].toSorted())
    expect(census.readings.some((r) => r.subject === `skill.${CORE_SKILL}`)).toBe(true)
    expect(census.readings.some((r) => r.subject === 'brief.default')).toBe(true)
    expect(census.writeTools).toBeGreaterThan(census.readTools)
  })

  test('the per-change sum is at least the core skill plus the write tool list', () => {
    const census = measure()
    const bytesOf = (subject: string) =>
      census.readings.find((r) => r.subject === subject)?.bytes ?? 0
    expect(bytesOf('perChange.fixed')).toBeGreaterThan(
      bytesOf(`skill.${CORE_SKILL}`) + bytesOf('mcp.toolsList.write')
    )
  })
})

describe('verdicts', () => {
  test('each canary reaches its expected verdict', () => {
    for (const canary of CANARIES)
      expect(overTarget(canary.input, TARGETS)).toBe(canary.expect === 'flag')
  })

  test('the table reports a missed target, a met one, and the delta since the freeze', () => {
    const table = formatTable(
      {
        briefSources: {},
        mcpBriefGap: undefined,
        templates: 0,
        skills: 0,
        readTools: 0,
        writeTools: 0,
        readings: [
          { subject: 'skill.big', family: 'skill', bytes: 5000 },
          { subject: 'brief.small', family: 'brief', bytes: 100 },
        ],
      },
      {
        $comment: '',
        targets: TARGETS,
        frozen: { date: '2026-12-15', bytes: { 'skill.big': 4000 } },
      }
    )
    expect(table).toContain('skill.big: 5,000 B')
    expect(table).toContain('904 to go')
    expect(table).toContain('+1,000 since the freeze')
    expect(table).toContain('brief.small: 100 B')
    expect(table).toContain('target 2,048 met')
    expect(table).toContain('new since the freeze')
  })
})

const storyRow = (status: string): string =>
  `| ${PORTABLE_INIT_CRITERION}        | writes the portable set | ${status}     |`

describe('the portable brief', () => {
  test('AGENTS.md is the source, and a CLAUDE.md importing it is its pointer', () => {
    const brief = portableBrief({ 'AGENTS.md': '# app\n', 'CLAUDE.md': '@AGENTS.md\n' })
    expect(brief).toEqual({ source: 'AGENTS.md', text: '# app\n', pointer: '@AGENTS.md\n' })
  })

  test('a CLAUDE.md that does not import AGENTS.md is not counted as its pointer', () => {
    expect(portableBrief({ 'AGENTS.md': 'a', 'CLAUDE.md': '# other' }).pointer).toBeUndefined()
  })

  test('a lone CLAUDE.md is still read as the brief, and no brief at all throws', () => {
    expect(portableBrief({ 'CLAUDE.md': '# app' }).source).toBe('CLAUDE.md')
    expect(() => portableBrief({})).toThrow()
  })

  test('every real scaffold reads AGENTS.md, with a pointer CLAUDE.md beside it', () => {
    const census = measure()
    expect(new Set(Object.values(census.briefSources))).toEqual(new Set(['AGENTS.md']))
    for (const slug of Object.keys(census.briefSources))
      expect(census.readings.some((r) => r.subject === `pointer.${slug}`)).toBe(true)
  })

  test('each source canary reaches its verdict', () => {
    for (const canary of SOURCE_CANARIES)
      expect(portableBrief(canary.input).source === 'AGENTS.md').toBe(canary.expect === 'flag')
  })

  test('the tripwire reads the story row, and a missing row throws', () => {
    expect(portableInitShipped(storyRow('⏳'))).toBe(false)
    expect(portableInitShipped(storyRow('✅'))).toBe(true)
    expect(() => portableInitShipped('| CLI-COMMANDS-INIT-001 | x | ✅ |')).toThrow()
  })

  test('the MCP project-brief gap names a brief file the MCP does not read', () => {
    // Every scaffold's brief is AGENTS.md, which the MCP reads: no gap.
    expect(measure().mcpBriefGap).toBeUndefined()
  })
})

describe('run', () => {
  test('passes on the real tree against the committed baseline (report-only)', () => {
    const outcome = runAgentContextBudget()
    expect(outcome.ok).toBe(true)
  })

  test('an empty root throws instead of passing over nothing', () => {
    const root = mkdtempSync(join(tmpdir(), 'sovrium-agent-context-budget-'))
    try {
      expect(() => runAgentContextBudget({ root })).toThrow()
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
