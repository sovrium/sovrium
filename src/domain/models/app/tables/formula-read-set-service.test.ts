/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { formulaDirectReads, formulaInputsOf, formulaReadSet } from './formula-read-set-service'

/**
 * The budget a separation-sized run must meet, in milliseconds. The input is
 * sized so code of the wrong cost would take over ten seconds while the correct
 * code takes a few milliseconds alone, so a second tells the two apart with
 * load headroom.
 */
const SEPARATION_BUDGET_MS = 1000

/** One run of `work`, timed. */
const timedRun = <A>(work: () => A): { readonly value: A; readonly ms: number } => {
  const started = performance.now()
  const value = work()
  return { value, ms: performance.now() - started }
}

/**
 * The fastest of up to three timed runs, stopping at the first within the
 * budget (code that met it once has the right cost) or past ten times it (no
 * load explains that; only the wrong cost does).
 */
const fastestRun = <A>(
  work: () => A,
  attemptsLeft = 3
): { readonly value: A; readonly ms: number } => {
  const run = timedRun(work)
  if (attemptsLeft <= 1 || run.ms <= SEPARATION_BUDGET_MS || run.ms > SEPARATION_BUDGET_MS * 10) {
    return run
  }
  const next = fastestRun(work, attemptsLeft - 1)
  return next.ms < run.ms ? next : run
}

const formula = (name: string, text: string) => ({ name, type: 'formula', formula: text })

const payroll = {
  fields: [
    { name: 'full_name', type: 'single-line-text' },
    { name: 'salary', type: 'decimal' },
    { name: 'bonus', type: 'decimal' },
    formula('annual_salary', 'salary * 12'),
    formula('annual_total', 'annual_salary + bonus'),
    formula('label', "UPPER(full_name) || ' earns'"),
    formula('rank', "CASE WHEN annual_total > 1 THEN 'high' ELSE 'low' END"),
  ],
}

describe('formulaDirectReads', () => {
  test('names the fields a formula reads, never a text literal', () => {
    expect(formulaDirectReads(payroll, 'label')).toEqual(['full_name'])
  })

  test('is empty for a field that is no formula', () => {
    expect(formulaDirectReads(payroll, 'salary')).toEqual([])
  })

  test('matches a name in any letter case, a double-quoted name and a name in braces', () => {
    const table = {
      fields: [
        { name: 'salary', type: 'decimal' },
        { name: 'bonus', type: 'decimal' },
        { name: 'rate', type: 'decimal' },
        formula('total', 'SALARY + "bonus" + {rate}'),
      ],
    }
    expect(formulaDirectReads(table, 'total')).toEqual(['salary', 'bonus', 'rate'])
  })

  test('counts a function name equal to a field name as a read (conservative)', () => {
    const table = {
      fields: [
        { name: 'length', type: 'integer' },
        { name: 'title' },
        formula('n', 'LENGTH(title)'),
      ],
    }
    expect(formulaDirectReads(table, 'n')).toEqual(['length', 'title'])
  })

  test("keeps a doubled quote inside a text literal out of the read set ('it''s salary')", () => {
    const table = {
      fields: [{ name: 'salary', type: 'decimal' }, formula('note', "'it''s salary' || 'x'")],
    }
    expect(formulaDirectReads(table, 'note')).toEqual([])
  })
})

describe('formulaReadSet', () => {
  test('follows a formula reading a formula down to the hidden plain field', () => {
    expect([...formulaReadSet(payroll, 'rank')].sort()).toEqual(
      ['annual_salary', 'annual_total', 'bonus', 'salary'].sort()
    )
  })

  test('stops on a circle instead of looping', () => {
    const circle = {
      fields: [{ name: 'x' }, formula('a', 'b + x'), formula('b', 'a + 1')],
    }
    expect([...formulaReadSet(circle, 'a')].sort()).toEqual(['b', 'x'])
  })

  test('reads through a circle from a formula outside it', () => {
    const circle = {
      fields: [{ name: 'x' }, formula('c', 'a * 2'), formula('a', 'b + x'), formula('b', 'a + 1')],
    }
    expect([...formulaReadSet(circle, 'c')].sort()).toEqual(['a', 'b', 'x'])
    expect([...formulaReadSet(circle, 'b')].sort()).toEqual(['a', 'x'])
  })
})

describe('formulaInputsOf', () => {
  test('answers the transitive read set, and the same set object on a second ask', () => {
    const first = formulaInputsOf(payroll, 'annual_total')
    expect([...first].sort()).toEqual(['annual_salary', 'bonus', 'salary'])
    expect(formulaInputsOf(payroll, 'annual_total')).toBe(first)
  })

  test('is empty without a table and for a plain field', () => {
    expect(formulaInputsOf(undefined, 'annual_total').size).toBe(0)
    expect(formulaInputsOf(payroll, 'salary').size).toBe(0)
  })
})

/**
 * A dense chain: each formula reads the two before it, so every formula is
 * reached along exponentially many paths while the table stays small.
 */
const denseChain = (length: number) => ({
  fields: [
    { name: 'base', type: 'decimal' },
    formula('f1', 'base + 1'),
    formula('f2', 'f1 + base'),
    ...Array.from({ length: length - 2 }, (_, index) =>
      formula(`f${index + 3}`, `f${index + 2} + f${index + 1}`)
    ),
  ],
})

describe('formulaReadSet — linear in the formulas and their references', () => {
  // A formula reached by several others is expanded once. Expanding it once
  // per path takes over a second at 28 formulas and grows by the golden ratio
  // with each formula, so about a minute at 36; once, a few milliseconds.
  test('reads a dense chain of 36 formulas without expanding a formula twice', () => {
    const table = denseChain(36)
    const { value: reads, ms } = fastestRun(() => formulaReadSet(table, 'f36'))
    expect(reads.size).toBe(36)
    expect(ms).toBeLessThan(SEPARATION_BUDGET_MS)
  })
})

describe('formulaReadSet: deep tables, walked without recursion', () => {
  test('reads a chain of 50,000 formulas down to its number field', () => {
    const size = 50_000
    const chain = {
      fields: [
        { name: 'amount', type: 'decimal' },
        ...Array.from({ length: size }, (_, index) =>
          formula(`f${index}`, index < size - 1 ? `f${index + 1} + 1` : 'amount * 2')
        ),
      ],
    }
    const started = performance.now()
    const reads = formulaReadSet(chain, 'f0')
    expect(performance.now() - started).toBeLessThan(2000)
    expect(reads.size).toBe(size)
    expect(reads.has('amount')).toBe(true)
    expect(reads.has('f0')).toBe(false)
    expect([...reads].slice(0, 3)).toEqual(['f1', 'f2', 'f3'])
    expect([...reads].at(-1)).toBe('amount')
  })

  test('orders a read set as each formula then the read sets of the formulas it names', () => {
    const table = {
      fields: [
        { name: 'a', type: 'decimal' },
        { name: 'b', type: 'decimal' },
        formula('top', 'right + left + a'),
        formula('left', 'b + deep'),
        formula('right', 'deep'),
        formula('deep', 'a * 2'),
      ],
    }
    // Direct reads in the table's order, then `left`'s, then `right`'s (already seen).
    expect([...formulaReadSet(table, 'top')]).toEqual(['a', 'left', 'right', 'b', 'deep'])
  })
})
