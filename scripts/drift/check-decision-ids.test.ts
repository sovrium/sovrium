/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  CANARIES,
  MIN_DECISION_HEADINGS,
  runDecisionIdDrift,
  scanDecisionHeadings,
} from './check-decision-ids'

/** A ledger padded past the floor with distinct ids, so a test can assert one thing. */
const ledger = (extra: string): string =>
  Array.from({ length: MIN_DECISION_HEADINGS + 5 }, (_, i) => `## DEC-${i + 1}: entry\n\nbody\n`)
    .join('\n')
    .concat('\n', extra)

describe('the scan', () => {
  test.each(CANARIES.map((c) => [c.name, c.input, c.expect] as const))(
    'canary: %s',
    (_name, input, expected) => {
      expect(scanDecisionHeadings(input).duplicates.length > 0).toBe(expected === 'flag')
    }
  )

  test('the canary set discriminates in both directions', () => {
    expect(CANARIES.some((c) => c.expect === 'flag')).toBe(true)
    expect(CANARIES.some((c) => c.expect === 'silent')).toBe(true)
  })

  test('a duplicate reports every line it opens', () => {
    const { duplicates } = scanDecisionHeadings('## DEC-9: a\n\n## DEC-9: b\n\n## DEC-9: c\n')
    expect(duplicates).toEqual([{ id: 'DEC-9', lines: [1, 3, 5] }])
  })

  test('a fence closed by a shorter marker stays open', () => {
    const { count } = scanDecisionHeadings(
      '````\n## DEC-1: q\n```\n## DEC-2: q\n````\n## DEC-3: r\n'
    )
    expect(count).toBe(1)
  })
})

describe('the gate', () => {
  test('the committed ledger has no duplicate id', () => {
    expect(runDecisionIdDrift().ok).toBe(true)
  })

  test('POSITIVE CONTROL — a collision appended to a real-sized ledger fails', () => {
    const outcome = runDecisionIdDrift(ledger('## DEC-7: a second DEC-7\n'))
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('DEC-7')
  })

  test('the walk floor throws rather than reporting an empty ledger as clean', () => {
    expect(() => runDecisionIdDrift('# Decisions\n')).toThrow(/below the floor of/)
  })
})
