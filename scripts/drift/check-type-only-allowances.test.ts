/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  CANARIES,
  evaluate,
  runTypeOnlyAllowances,
  scanAllowances,
} from './check-type-only-allowances'

const config = (rules: string): string =>
  `export default [{ rules: { 'boundaries/dependencies': ['error', { rules: [\n${rules}\n] }] } }]\n`

describe('scanAllowances', () => {
  test('a type-only claim on a value allowance fails, naming the line and the fix', () => {
    const scan = scanAllowances(
      config("  { from: [t('a')], allow: { to: [t('b'), // Type-only: a parameter\n t('c')] } },"),
      'probe.ts'
    )
    expect(scan.claims).toBe(1)
    expect(scan.failures).toHaveLength(1)
    expect(scan.failures[0]).toContain(":2 t('b')")
    expect(scan.failures[0]).toContain("dependency: { kind: 'type' }")
  })

  test('a trailing comment belongs to its own entry, not to the next one', () => {
    const scan = scanAllowances(
      config(
        "  { from: [t('a')], allow: { to: [t('b'), // type only\n t('c'), // value at x.ts:1\n] } },"
      ),
      'probe.ts'
    )
    expect(scan.entries).toBe(2)
    expect(scan.claims).toBe(1)
  })

  test('the same claim under `dependency: { kind: "type" }` passes', () => {
    const scan = scanAllowances(
      config(
        "  { from: [t('a')], allow: { to: [\n // TYPE-ONLY at every site\n t('b')], dependency: { kind: 'type' } } },"
      ),
      'probe.ts'
    )
    expect(scan.claims).toBe(1)
    expect(scan.failures).toEqual([])
  })

  test('a comment on the whole rule object is not a claim on an entry', () => {
    const scan = scanAllowances(
      config("  // this rule is NOT type-only\n  { from: [t('a')], allow: { to: [t('b')] } },"),
      'probe.ts'
    )
    expect(scan.claims).toBe(0)
  })
})

describe('the verdict', () => {
  test('every canary direction is represented', () => {
    expect(CANARIES.some((c) => c.expect === 'flag')).toBe(true)
    expect(CANARIES.some((c) => c.expect === 'silent')).toBe(true)
  })

  test('a failure is a red outcome that names the mechanism', () => {
    const outcome = evaluate({ entries: 1, claims: 1, failures: ['x'] })
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('kind: "type"')
  })

  test('the real tree holds every claim it makes', () => {
    expect(runTypeOnlyAllowances().ok).toBe(true)
  })
})
