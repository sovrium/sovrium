/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import {
  compareToBaseline,
  countAssertions,
  isThin,
  runDomainTestSubstance,
} from './check-domain-test-substance'

const dir = mkdtempSync(join(tmpdir(), 'sovrium-domain-test-substance-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const count = (text: string): number => countAssertions('probe.test.ts', text)

describe('countAssertions', () => {
  test('counts expect, expect<T> and expectTypeOf call sites', () => {
    expect(
      count(
        "test('t', () => { expect(a).toBe(1); expect<number>(b).toBe(2); expectTypeOf(c).toEqualTypeOf<string>() })\n"
      )
    ).toBe(3)
  })

  test('does not count expect.assertions or expect.hasAssertions', () => {
    expect(
      count(
        "test('t', () => { expect.assertions(1); expect.hasAssertions(); expect(a).toBe(1) })\n"
      )
    ).toBe(1)
  })

  test('counts an imported assert helper', () => {
    expect(count("test('t', () => { assertConfigIsTree(app) })\n")).toBe(1)
  })

  test('weights a repeated site as two: loops, iterator callbacks, X.each', () => {
    expect(count('for (const c of cases) test(c, () => { expect(f(c)).toBe(1) })\n')).toBe(2)
    expect(count('cases.forEach((c) => { test(c, () => { expect(f(c)).toBe(1) }) })\n')).toBe(2)
    expect(
      count("describe.each([[1]])('d %p', (n) => { test('t', () => { expect(n).toBe(1) }) })\n")
    ).toBe(2)
  })

  test('counts a local helper at its call sites, by its own weight, never inside its body', () => {
    const helper = 'const check = (x: number) => { expect(x).toBe(1); expect(x).not.toBe(2) }\n'
    expect(count(helper)).toBe(0)
    expect(count(`${helper}test('t', () => { check(1) })\n`)).toBe(2)
    expect(count(`${helper}test('a', () => { check(1) })\ntest('b', () => { check(1) })\n`)).toBe(4)
  })

  test('follows a helper that calls another helper', () => {
    expect(
      count(
        "function inner(x: number) { expect(x).toBe(1) }\nfunction outer(x: number) { inner(x) }\ntest('t', () => { outer(1); outer(2) })\n"
      )
    ).toBe(2)
  })
})

describe('isThin', () => {
  test('a single assertion and no assertion are thin, two are not', () => {
    expect(isThin('p.test.ts', "test('t', () => { expect(a).toBe(1) })\n")).toBe(true)
    expect(isThin('p.test.ts', "test('t', () => { f() })\n")).toBe(true)
    expect(isThin('p.test.ts', "test('t', () => { expect(a).toBe(1); expect(b).toBe(2) })\n")).toBe(
      false
    )
  })
})

describe('compareToBaseline', () => {
  test('names a new thin file and a stale row, sorted', () => {
    expect(compareToBaseline(['b', 'a', 'c'], ['c', 'z'])).toEqual({
      added: ['a', 'b'],
      stale: ['z'],
    })
  })

  test('an equal set passes', () => {
    expect(compareToBaseline(['a'], ['a'])).toEqual({ added: [], stale: [] })
  })
})

describe('runDomainTestSubstance on planted files', () => {
  const thin = join(dir, 'thin.test.ts')
  const full = join(dir, 'full.test.ts')
  writeFileSync(thin, "test('t', () => { expect(LIMIT).toBe(120) })\n")
  writeFileSync(full, "test('t', () => { expect(a).toBe(1); expect(b).toBe(2) })\n")
  const baselinePath = join(dir, 'baseline.json')

  test('a planted thin file absent from the baseline fails', () => {
    writeFileSync(baselinePath, '[]\n')
    const outcome = runDomainTestSubstance({ files: [thin, full], baselinePath })
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('not in the baseline')
    expect(Object.values(outcome.census.thin)).toEqual([1])
  })

  test('--update-baseline refuses to add it', () => {
    writeFileSync(baselinePath, '[]\n')
    const outcome = runDomainTestSubstance({
      files: [thin, full],
      baselinePath,
      rewriteBaseline: true,
    })
    expect(outcome.ok).toBe(false)
    expect(readFileSync(baselinePath, 'utf8')).toBe('[]\n')
  })

  test('a stale row fails, and --update-baseline prunes it', () => {
    writeFileSync(baselinePath, '["src/domain/gone.test.ts"]\n')
    expect(runDomainTestSubstance({ files: [full], baselinePath }).ok).toBe(false)
    expect(runDomainTestSubstance({ files: [full], baselinePath, rewriteBaseline: true }).ok).toBe(
      true
    )
    expect(JSON.parse(readFileSync(baselinePath, 'utf8'))).toEqual([])
    expect(runDomainTestSubstance({ files: [full], baselinePath }).ok).toBe(true)
  })
})

describe('the real tree', () => {
  test(
    'matches the committed baseline',
    () => {
      const outcome = runDomainTestSubstance()
      expect(outcome.report).toBe('')
      expect(outcome.ok).toBe(true)
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )
})
