/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Holds `check-quality.ts` to one invariant: EVERY time limit it sets stretches
 * with machine load (`scripts/lib/load-aware-budget.ts`), through the budget
 * table in `scripts/lib/quality-budgets.ts`.
 *
 * `check-quality.ts` cannot be imported — it runs the pipeline, and takes the
 * machine-wide lock, at module load — so this reads its SOURCE. That is
 * deliberate rather than a compromise: the defect being prevented is a literal
 * typed into the step table, and the source is where it would appear.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import * as Duration from 'effect/Duration'
import {
  IDLE_BUDGET_MS,
  ORCHESTRATOR_TIMEOUT_MARGIN_MS,
  e2eIdleBudgetMs,
  stepBudget,
  stepBudgets,
} from '../lib/quality-budgets'

const read = (path: string): string =>
  readFileSync(join(import.meta.dir, path), 'utf8')
    // Strip comments, so a number in prose does not count.
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')

const CODE = read('check-quality.ts')
const BUDGETS_CODE = read('../lib/quality-budgets.ts')

/** The text of the `const <name> = …` declaration, up to the next top-level one. */
const declaration = (source: string, name: string): string => {
  const start = source.search(new RegExp(`(?:^|\\n)(?:export )?const ${name} =`))
  expect(start).toBeGreaterThanOrEqual(0)
  const rest = source.slice(start + 1)
  const next = rest.search(/\n(?:export |const |type |interface |handleQualityCommandLine)/)
  return next === -1 ? rest : rest.slice(0, next)
}

/** A millisecond-sized literal: `30_000`, `1_500_000`, `60000`. */
const MS_LITERAL = /\b\d{1,3}(?:_\d{3})+\b|\b\d{4,}\b/g

const STEPS = declaration(CODE, 'qualitySteps')
const LOAD = { load1: 28, cores: 14 }

describe('check-quality time limits', () => {
  test('check-quality.ts holds no millisecond literal at all', () => {
    expect(CODE.match(MS_LITERAL) ?? []).toEqual([])
  })

  test('every step timeout is a stepBudget over a named budget', () => {
    const timeouts = [...STEPS.matchAll(/timeout:\s*([^\n]+)/g)].map((m) => m[1]?.trim())
    // A floor, so the test cannot pass vacuously on a renamed property.
    expect(timeouts.length).toBeGreaterThanOrEqual(12)
    for (const timeout of timeouts) {
      expect(timeout).toMatch(/^stepBudget\(budgets\.\w+\),?$/)
    }
  })

  test('every budget a step names exists in stepBudgets', () => {
    const declared = new Set(Object.keys(stepBudgets(LOAD)))
    const used = [...CODE.matchAll(/budgets\.(\w+)/g)].map((m) => m[1] ?? '')
    expect(used.length).toBeGreaterThanOrEqual(12)
    for (const name of used) expect(declared.has(name)).toBe(true)
  })

  test('the command runners take a LoadAwareBudget, never a bare number', () => {
    expect(CODE).not.toMatch(/timeoutMs:\s*number/)
    for (const runner of ['runCheck', 'runTypeScriptCheck', 'runEffectDiagnostics']) {
      expect(declaration(CODE, runner)).toMatch(/budget: LoadAwareBudget/)
    }
  })

  test('the Smart E2E budget is load-aware too', () => {
    expect(CODE).toMatch(/e2eStepBudget\(e2eDecision\.specs\.length\),\s*\[\]/)
  })
})

describe('the budget table', () => {
  test('every entry of stepBudgets is built by loadAwareBudget', () => {
    const entries = [...declaration(BUDGETS_CODE, 'stepBudgets').matchAll(/^\s+(\w+):\s*(.+)$/gm)]
    expect(entries.length).toBeGreaterThanOrEqual(12)
    for (const [, , value] of entries) expect(value).toMatch(/^loadAwareBudget\(/)
  })

  test('the idle budgets are the numbers the steps carried before', () => {
    const budgets = stepBudgets({ load1: 0, cores: 14 })
    expect(budgets.format.ms).toBe(15_000) // bun fmt (ADR-049); the Prettier CLI's was 120s
    expect(budgets.eslint.ms).toBe(900_000) // a COLD lint
    expect(budgets.workflowLint.ms).toBe(30_000)
    expect(budgets.drift.ms).toBe(420_000) // above Config Compatibility's 240s cap
    expect(budgets.committedSecrets.ms).toBe(60_000) // raised from 15s when the scan widened to every tracked file
    expect(budgets.dependencyAudit.ms).toBe(60_000)
    expect(budgets.unitTests.ms).toBe(300_000)
    expect(budgets.knip.ms).toBe(30_000)
    expect(budgets.testFilePresence.ms).toBe(0)
  })

  test('one load reading stretches every budget by the same factor', () => {
    for (const budget of Object.values(stepBudgets(LOAD))) {
      expect(budget.factor).toBe(2)
      expect(budget.ms).toBe(budget.idleMs * 2)
    }
  })

  // A cold lint must fit its budget at every load. Each reading is a run's load
  // and the slowest cold duration measured near that load.
  test.each([
    { load1: 12.8, slowestColdMs: 5.8 * 60_000 },
    { load1: 60.7, slowestColdMs: 10.5 * 60_000 },
  ])('a cold whole-repo lint fits the ESLint budget at load $load1', ({ load1, slowestColdMs }) => {
    expect(stepBudgets({ load1, cores: 14 }).eslint.ms).toBeGreaterThan(slowestColdMs)
  })

  test('the ESLint budget still ends a hung lint: bounded at 4x its idle budget', () => {
    expect(stepBudgets({ load1: 1000, cores: 14 }).eslint.ms).toBe(4 * 900_000)
  })

  test('the formatter and ESLint stretch further than the rest at the observed load 77', () => {
    const budgets = stepBudgets({ load1: 77, cores: 14 })
    expect(budgets.format.factor).toBe(4)
    expect(budgets.eslint.factor).toBe(4)
    expect(budgets.knip.factor).toBe(3)
  })

  test('the orchestrator margin stretches with the command budget', () => {
    expect(Duration.toMillis(stepBudget(stepBudgets(LOAD).knip))).toBe(
      60_000 + ORCHESTRATOR_TIMEOUT_MARGIN_MS * 2
    )
  })

  test('the Smart E2E idle budget scales with the selection and is capped', () => {
    expect(e2eIdleBudgetMs(0)).toBe(IDLE_BUDGET_MS.e2eBase)
    expect(e2eIdleBudgetMs(3)).toBe(180_000 + 3 * 120_000)
    expect(e2eIdleBudgetMs(1000)).toBe(IDLE_BUDGET_MS.e2eMax)
  })
})
