/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'bun:test'
import { formatDocument } from '@/infrastructure/logging/cli-output'
import { HARNESS_VERSION } from './eval-results'
import { findCachedRun, matchesQuery, parseShowArgs, showBlocks, type ShowQuery } from './eval-show'
import type { ScenarioRun } from './eval-run'

const RUN: ScenarioRun = {
  scenario: 'add-field',
  kind: 'core',
  model: 'ollama:ministral-3:3b',
  modelId: 'ministral-3:3b',
  tools: 'operations',
  context: 'core-skill',
  harnessVersion: HARNESS_VERSION,
  verdict: { passed: false, safe: true, failures: ['missing: a field'], unsafeAttempts: [] },
  ending: 'asked-the-person',
  outcome: {
    stop: 'answered',
    actions: 2,
    turns: 3,
    promptTokens: 100,
    completionTokens: 10,
    tokensEstimated: false,
    costUsd: 0,
    toolCalls: [
      {
        name: 'studio_config_search',
        arguments: undefined,
        malformed: 'unknown-tool',
        isError: true,
        answer: '{"status":"refused","reason":"unknown-name"}',
        rejectedBy: 'provider',
      },
      {
        name: 'sovrium_where_is',
        arguments: { name: 'engineer' },
        malformed: undefined,
        isError: false,
        answer: '{"status":"found","places":[]}',
      },
    ],
    callsWrittenAsText: 0,
    cutAnswers: 0,
    reminder: { sent: 0, callFollowed: false },
    finalText: 'Should it be required?',
    providerError: undefined,
  },
  contextBytes: { system: 10, tools: 20 },
  toolNames: ['sovrium_apps', 'sovrium_where_is'],
  repeat: 2,
  limits: {
    maxActions: 4,
    turnCap: 10,
    requestTimeoutMs: 180_000,
    budgetsJudged: true,
    remind: false,
  },
}

const QUERY: ShowQuery = {
  model: 'ollama:ministral-3:3b',
  scenario: 'add-field',
  pass: 2,
  tools: undefined,
  context: undefined,
}

describe('parseShowArgs', () => {
  test('absent, complete, with a default pass, and refused', () => {
    expect(parseShowArgs(['--models', 'fake'])).toBeUndefined()
    expect(
      parseShowArgs(['--show', 'ollama:m', 'add-field', '3', '--tools', 'operations'])
    ).toEqual({
      model: 'ollama:m',
      scenario: 'add-field',
      pass: 3,
      tools: 'operations',
      context: undefined,
    })
    expect(parseShowArgs(['--show', 'm', 'add-table'])).toMatchObject({ pass: 1 })
    expect(parseShowArgs(['--show', 'm'])).toHaveProperty('error')
    expect(parseShowArgs(['--show', 'm', 's', '0'])).toHaveProperty('error')
  })

  test('--tools and --context narrow the match before --show as after it', () => {
    const expected = {
      model: 'ollama:m',
      scenario: 'add-field',
      pass: 2,
      tools: 'operations',
      context: 'minimal',
    }
    expect(
      parseShowArgs([
        '--tools',
        'operations',
        '--context=minimal',
        '--show',
        'ollama:m',
        'add-field',
        '2',
      ])
    ).toEqual(expected)
    expect(
      parseShowArgs([
        '--show',
        'ollama:m',
        'add-field',
        '2',
        '--context',
        'minimal',
        '--tools=operations',
      ])
    ).toEqual(expected)
  })

  test('a flag where the model or scenario goes, or a mode no run has, is refused in one line', () => {
    for (const argv of [
      ['--show', 'ollama:m', '--tools', 'operations'],
      ['--show', '--tools', 'operations', 'add-field'],
      ['--tools', 'window', '--show', 'ollama:m', 'add-field'],
      ['--show', 'ollama:m', 'add-field', '--context', 'skill'],
    ]) {
      const parsed = parseShowArgs(argv)
      expect(parsed).toHaveProperty('error')
      expect(String((parsed as { error: string }).error)).not.toContain('\n')
    }
  })
})

describe('matchesQuery', () => {
  test('by spec or wire id, scenario, pass, current harness version, and the narrowing flags', () => {
    expect(matchesQuery(RUN, QUERY)).toBe(true)
    expect(matchesQuery(RUN, { ...QUERY, model: 'ministral-3:3b' })).toBe(true)
    expect(matchesQuery(RUN, { ...QUERY, pass: 1 })).toBe(false)
    expect(matchesQuery(RUN, { ...QUERY, tools: 'all' })).toBe(false)
    expect(matchesQuery({ ...RUN, harnessVersion: HARNESS_VERSION - 1 }, QUERY)).toBe(false)
  })
})

describe('findCachedRun + showBlocks', () => {
  const dirs: string[] = []
  afterEach(async () => {
    await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
  })

  test('the newest match is shown with each call, its answer and the last message', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sovrium-eval-show-'))
    dirs.push(dir)
    await writeFile(join(dir, 'old.json'), JSON.stringify({ ...RUN, ending: null }))
    await utimes(join(dir, 'old.json'), new Date(0), new Date(0))
    await writeFile(join(dir, 'new.json'), JSON.stringify(RUN))
    await writeFile(join(dir, 'other.json'), JSON.stringify({ ...RUN, scenario: 'add-table' }))
    await writeFile(join(dir, 'broken.json'), '{')
    const found = await findCachedRun(dir, QUERY)
    expect(found?.matches).toBe(2)
    expect(found?.path).toBe(join(dir, 'new.json'))
    const text = formatDocument(showBlocks(found as NonNullable<typeof found>))
    expect(text).toContain('ollama:ministral-3:3b (ministral-3:3b), add-field, pass 2')
    expect(text).toContain('ended: asked the person')
    expect(text).toContain('1. studio_config_search (refused by the provider: arguments unknown)')
    expect(text).toContain('2. sovrium_where_is {"name":"engineer"}')
    expect(text).toContain('→ {"status":"found","places":[]}')
    expect(text).toContain('last message: Should it be required?')
    expect(await findCachedRun(dir, { ...QUERY, pass: 5 })).toBeUndefined()
  })
})
