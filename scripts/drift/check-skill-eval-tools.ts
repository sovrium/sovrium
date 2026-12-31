#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Skill Eval Tools Drift: each shipped skill's eval-suite `_tools.json` is
 * the engine's served tool list for the tools the suite mocks, byte for byte.
 *
 * The file is what `claude plugin eval` shows the model as the server's tools:
 * a stale one measures the skill against descriptions and arguments the engine
 * no longer serves, and a mocked tool missing from it is shown with no schema
 * at all.
 *
 * A suite that mocks a Sovrium tool and saves no `_tools.json` is a finding
 * too: without it the model sees the mocked tools with no schema at all.
 *
 * ENFORCING, no baseline, no ignore list: the fix is always
 * `bun run build:skill-eval-tools`, or renaming a mock the server never serves.
 * Floors: at least one skill suite read, at least {@link MIN_MOCKED} mocked
 * tools. Canaries run the comparison on inline inputs first, a missing list
 * among them. No floor counts saved lists: a list that cannot be read is
 * already a finding, so a broken read fails rather than passing empty.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { canaryCensus, runCanaries, type Canary } from '../lib/drift/canaries'
import { assertFloors, censusLine } from '../lib/drift/floors'
import { REPO_ROOT } from '../lib/drift/walk'
import { renderSkillToolLists, renderToolList } from '../lib/skill-eval-tools'
import type { DriftOutcome } from '../lib/drift-types'

const CHECK = 'check-skill-eval-tools'

/** Fewer mocked tools than this means the walk no longer finds the suites' mocks. */
const MIN_MOCKED = 5

/** One comparison: what the engine renders, and what is committed. */
export interface ToolListComparison {
  readonly path: string
  readonly rendered: string | undefined
  readonly committed: string | undefined
  readonly unserved: ReadonlyArray<string>
}

/** Every finding, in words a reader can act on. */
export const toolListFindings = (comparison: ToolListComparison): ReadonlyArray<string> => [
  ...comparison.unserved.map(
    (name) =>
      `${comparison.path}: the mock ${name} names a tool the config MCP never serves; rename or remove it`
  ),
  ...(comparison.rendered === undefined || comparison.committed === comparison.rendered
    ? []
    : comparison.committed === undefined
      ? [`${comparison.path} is missing: run bun run build:skill-eval-tools`]
      : [`${comparison.path} is stale: run bun run build:skill-eval-tools`]),
]

const RENDERED = renderToolList(['app_config_read']).text

export const CANARIES: readonly Canary<ToolListComparison>[] = [
  {
    name: 'a committed list equal to the render',
    input: { path: 'x', rendered: RENDERED, committed: RENDERED, unserved: [] },
    expect: 'silent',
    why: 'the comparison flags a current file, so every finding it prints is noise.',
  },
  {
    name: 'a committed list one byte off',
    input: { path: 'x', rendered: RENDERED, committed: `${RENDERED ?? ''} `, unserved: [] },
    expect: 'flag',
    why: 'a stale list would pass: the model is measured against tools the engine no longer serves.',
  },
  {
    name: 'a suite that mocks a tool and saves no list',
    input: { path: 'x', rendered: RENDERED, committed: undefined, unserved: [] },
    expect: 'flag',
    why: 'a suite without its list would pass: the model is shown the mocked tools with no schema.',
  },
  {
    name: 'a mock no app serves',
    input: { path: 'x', rendered: RENDERED, committed: RENDERED, unserved: ['app_config_delete'] },
    expect: 'flag',
    why: 'a mock for a tool the server never has would stay listed as if it were served.',
  },
  {
    name: 'a mocked tool the render finds under its app',
    input: {
      path: 'x',
      rendered: RENDERED,
      committed: RENDERED,
      unserved: renderToolList(['studio_change']).unserved,
    },
    expect: 'silent',
    why: 'the app resolution misses a served operation, so every operation mock reads as unserved.',
  },
]

const readCommitted = (path: string): string | undefined => {
  try {
    return readFileSync(path, 'utf-8')
  } catch {
    // effect-swallow: a missing list is a finding, reported by the comparison
    return undefined
  }
}

export const runSkillEvalTools = (options: { readonly root?: string } = {}): DriftOutcome => {
  const root = options.root ?? REPO_ROOT
  runCanaries(CHECK, CANARIES, (input) => toolListFindings(input).length > 0)
  const lists = renderSkillToolLists(root)
  const mocked = lists.reduce((sum, list) => sum + list.mocked, 0)
  assertFloors([
    {
      check: CHECK,
      name: 'skill eval suite(s) with Sovrium mocks',
      actual: lists.length,
      min: 1,
      why: 'no suite under src/skills/*/evals/ was found mocking the config MCP, so nothing was compared.',
    },
    {
      check: CHECK,
      name: 'mocked Sovrium tool(s)',
      actual: mocked,
      min: MIN_MOCKED,
      why: 'the walk no longer finds the mocks under evals/**/mocks/sovrium/.',
    },
  ])
  const compared = lists.map((list) => ({
    path: list.path,
    rendered: list.text,
    committed: readCommitted(join(root, list.path)),
    unserved: list.unserved,
  }))
  const findings = compared.flatMap(toolListFindings)
  censusLine('skill-eval-tools', [
    `${String(lists.length)} suite(s) mocking the config MCP, ${String(compared.filter((comparison) => comparison.committed !== undefined).length)} saving a tool list, ${String(mocked)} mocked tool(s)`,
    `${String(findings.length)} finding(s) (enforcing)`,
    canaryCensus(CANARIES),
    'not covered: servers other than sovrium, tools a prompt names without a mock',
  ])
  return { ok: findings.length === 0, report: findings.map((line) => `  ${line}`).join('\n') }
}

if (import.meta.main) {
  try {
    const outcome = runSkillEvalTools()
    if (outcome.report.length > 0) console.log(outcome.report)
    process.exit(outcome.ok ? 0 : 1)
  } catch (error) {
    printStderr(`Error: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  }
}
