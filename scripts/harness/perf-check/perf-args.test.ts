/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isReportOnlyShape } from '../../lib/perf-budgets'
import {
  PERF_LOAD_SHAPES,
  PERF_OPT_IN_SHAPES,
  PERF_SHAPES,
  isLoadGatedPlan,
  isLoadOnlyPlan,
  parsePerfArgs,
  specFilesOf,
} from './perf-args'

const planOf = (argv: readonly string[]) => {
  const parsed = parsePerfArgs(argv)
  if ('error' in parsed) throw new Error(parsed.error)
  return parsed.plan
}

describe('parsePerfArgs', () => {
  test('the default is counts, every shape, SQLite, the binary, budgets held', () => {
    const plan = planOf([])
    expect(plan.mode).toBe('counts')
    expect(plan.shapes).toEqual([...PERF_SHAPES])
    expect(plan.dialects).toEqual(['sqlite'])
    expect(plan.source).toBe(false)
    expect(plan.budgets).toBe(true)
    expect(plan.outDir).toBe('perf-results')
  })

  test('the load gate is 10, the people distinct and admins, the pool the server default', () => {
    const plan = planOf([])
    expect(plan.loadMax).toBe(10)
    expect(plan.sameAccount).toBe(false)
    expect(plan.peopleRoles).toEqual([])
    expect(plan.poolMax).toBeUndefined()
  })

  test('the gate, the one-account variant, the roles and the pool are read', () => {
    const plan = planOf([
      '--shape',
      'load-people',
      '--load-max',
      '6.5',
      '--same-account',
      '--people-roles',
      'admin,member',
      '--pool-max',
      '24',
    ])
    expect(plan.loadMax).toBe(6.5)
    expect(plan.sameAccount).toBe(true)
    expect(plan.peopleRoles).toEqual(['admin', 'member'])
    expect(plan.poolMax).toBe(24)
  })

  test('only a timed run of load shapes is load-gated; it waits 600 s before the lock by default', () => {
    expect(isLoadGatedPlan(planOf(['--timed', '--shape', 'load-people']))).toBe(true)
    expect(isLoadGatedPlan(planOf(['--counts', '--shape', 'load-people']))).toBe(false)
    expect(isLoadGatedPlan(planOf(['--timed', '--shape', 'control']))).toBe(false)
    expect(planOf([]).quietWaitS).toBe(600)
    expect(planOf(['--quiet-wait', '0']).quietWaitS).toBe(0)
    expect(parsePerfArgs(['--quiet-wait', '-1'])).toHaveProperty('error')
  })

  test('a gate, a pool or roles that are not numbers or names are refused', () => {
    expect(parsePerfArgs(['--load-max', '0'])).toHaveProperty('error')
    expect(parsePerfArgs(['--load-max', 'high'])).toHaveProperty('error')
    expect(parsePerfArgs(['--pool-max', '2.5'])).toHaveProperty('error')
    expect(parsePerfArgs(['--people-roles', 'Admin;drop'])).toHaveProperty('error')
    expect(parsePerfArgs(['--pool-max'])).toHaveProperty('error')
  })

  test('timed mode never holds budgets', () => {
    expect(planOf(['--timed']).budgets).toBe(false)
  })

  test('shapes, engines, source, wait and the output directory are read', () => {
    const plan = planOf([
      '--shape',
      'portal-islands',
      '--shape',
      'control',
      '--dialects',
      'sqlite,postgres',
      '--source',
      '--wait',
      '--out',
      'tmp-perf',
      '--no-budgets',
    ])
    expect(plan.shapes).toEqual(['portal-islands', 'control'])
    expect(plan.dialects).toEqual(['sqlite', 'postgres'])
    expect(plan.source).toBe(true)
    expect(plan.wait).toBe(true)
    expect(plan.outDir).toBe('tmp-perf')
    expect(plan.budgets).toBe(false)
  })

  test.each([
    [['--counts', '--timed'], 'two runs'],
    [['--shape', 'growth'], 'unknown shape'],
    [['--dialects', 'mysql'], 'unknown dialect'],
    [['--shape'], 'needs a value'],
    [['--fast'], 'unknown argument'],
  ])('refuses %j', (argv, message) => {
    const parsed = parsePerfArgs(argv)
    expect('error' in parsed && parsed.error).toContain(message)
  })

  test('each shape is one spec file under specs/perf/', () => {
    expect(specFilesOf(planOf(['--shape', 'control']))).toEqual(['specs/perf/control.perf.ts'])
  })
})

describe('load shapes: opt-in and report-only', () => {
  test('every load shape is accepted and maps to its own spec file', () => {
    for (const shape of PERF_LOAD_SHAPES) {
      expect(specFilesOf(planOf(['--shape', shape]))).toEqual([`specs/perf/${shape}.perf.ts`])
    }
  })

  test('the default run holds exactly the budgeted shapes, no load shape', () => {
    expect(planOf([]).shapes).toEqual([
      'control',
      'crm-readmodel',
      'portal-islands',
      'raw-read',
      'children-list-windows',
      'organizations',
      'bucket-files',
    ])
    expect(planOf(['--counts', '--wait']).shapes.some(isReportOnlyShape)).toBe(false)
  })

  test('an opt-in shape runs only when named, and is held to the budgets', () => {
    expect(planOf([]).shapes).not.toContain('automation-fanout')
    expect(planOf(['--shape', 'automation-fanout']).shapes).toEqual(['automation-fanout'])
    expect(PERF_OPT_IN_SHAPES.some(isReportOnlyShape)).toBe(false)
  })

  test('every load shape is report-only to the budgets, and no default shape is', () => {
    expect(PERF_LOAD_SHAPES.every(isReportOnlyShape)).toBe(true)
    expect(PERF_SHAPES.some(isReportOnlyShape)).toBe(false)
  })

  test('only a run of load shapes alone gets the long time budget', () => {
    expect(isLoadOnlyPlan(planOf(['--shape', 'load-boot', '--shape', 'load-views']))).toBe(true)
    expect(isLoadOnlyPlan(planOf(['--shape', 'load-boot', '--shape', 'control']))).toBe(false)
    expect(isLoadOnlyPlan(planOf([]))).toBe(false)
  })

  test('the reference machine is opt-in, and never from source', () => {
    expect(planOf([]).referenceMachine).toBe(false)
    expect(planOf(['--reference-machine']).referenceMachine).toBe(true)
    const parsed = parsePerfArgs(['--reference-machine', '--source'])
    expect('error' in parsed && parsed.error).toContain('--source has no runtime there')
  })

  test('an unknown load-* name is still refused', () => {
    const parsed = parsePerfArgs(['--shape', 'load-everything'])
    expect('error' in parsed && parsed.error).toContain('unknown shape')
  })
})
