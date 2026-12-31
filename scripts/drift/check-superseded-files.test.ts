/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  evaluateSuperseded,
  parseLedger,
  runSupersededFiles,
  versionAtLeast,
  type SupersededRow,
} from './check-superseded-files'

const row = (over: Partial<SupersededRow> = {}): SupersededRow => ({
  subject: 'src/x.ts',
  kind: 'file',
  replacement: 'src/y.ts',
  deleteBy: '0.40.0',
  reason: 'ported',
  ...over,
})

describe('Superseded Files Drift', () => {
  test('the real ledgers are green', () => {
    expect(runSupersededFiles().ok).toBe(true)
  })

  test('versions compare numerically', () => {
    expect(versionAtLeast('0.40.0', '0.40.0')).toBe(true)
    expect(versionAtLeast('0.100.0', '0.40.0')).toBe(true)
    expect(versionAtLeast('0.39.9', '0.40.0')).toBe(false)
  })

  test('a present row before its release is a debt, not a finding', () => {
    const outcome = evaluateSuperseded({
      version: '0.37.0',
      rows: [row()],
      problems: [],
      present: () => true,
    })
    expect(outcome.ok).toBe(true)
  })

  test('(a) OVERDUE: present once the release is cut', () => {
    const outcome = evaluateSuperseded({
      version: '0.40.0',
      rows: [row({ kind: 'token', subject: '--sv-bg' })],
      problems: [],
      present: () => true,
    })
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('OVERDUE: token --sv-bg')
  })

  test('(b) STALE: a row whose subject is gone', () => {
    const outcome = evaluateSuperseded({
      version: '0.37.0',
      rows: [row()],
      problems: [],
      present: () => false,
    })
    expect(outcome.report).toContain('STALE: file src/x.ts')
  })

  test('a malformed row is refused, never skipped', () => {
    const parsed = parseLedger(
      '[{"path":"a","replacement":"b","deleteBy":"P10","reason":"r"}]',
      'file',
      'L'
    )
    expect(parsed.rows).toEqual([])
    expect(parsed.problems[0]).toContain('x.y.z `deleteBy`')
    expect(parseLedger('{}', 'token', 'L').problems).toEqual(['L is not a JSON array'])
    expect(
      parseLedger(
        '[{"token":"--sv-bg","replacement":"--background","deleteBy":"0.40.0","reason":"alias"}]',
        'token',
        'L'
      ).rows
    ).toHaveLength(1)
  })
})
