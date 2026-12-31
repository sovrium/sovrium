/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Result, Schema } from 'effect'
import {
  collectDecodeFindings,
  collectDecodeProblems,
  collectExcessPropertyFindings,
  type DecodeHints,
} from './decode-problems'

const NO_HINTS: DecodeHints = {
  excessKey: () => undefined,
  retiredComponentType: () => undefined,
  retiredAction: () => undefined,
  retiredValueLines: (lines) => lines,
}

const Root = Schema.Struct({ name: Schema.String, label: Schema.optional(Schema.String) })

const issueOf = (value: unknown) => {
  const result = Schema.decodeUnknownResult(Root, {
    onExcessProperty: 'error',
    reportInput: true,
    errors: 'all',
  })(value)
  if (!Result.isFailure(result)) throw new Error('expected a decode failure')
  return result.failure.issue
}

describe('collectDecodeFindings', () => {
  test('explains an unknown key with a near-miss suggestion', () => {
    expect(collectDecodeFindings(issueOf({ name: 'a', lable: 'x' }), NO_HINTS)).toEqual([
      {
        kind: 'excess-property',
        key: 'lable',
        path: '',
        nodeLabel: undefined,
        accepted: ['name', 'label'],
        suggestion: 'label',
        migration: undefined,
      },
    ])
  })

  test('takes the destination of a removed key from the hints it is handed', () => {
    const hints: DecodeHints = { ...NO_HINTS, excessKey: (_, __, key) => `\`${key}\` moved` }
    const [finding] = collectExcessPropertyFindings(issueOf({ name: 'a', old: 1 }), hints)
    expect(finding?.migration).toBe('`old` moved')
  })
})

describe('collectDecodeProblems', () => {
  test('keeps what it cannot explain in the decoder words, ordered as the document reads', () => {
    const document = { lable: 'x', name: 1 }
    const problems = collectDecodeProblems(issueOf(document), NO_HINTS, document)
    expect(problems.map((problem) => problem.kind)).toEqual(['excess-property', 'decoder-message'])
  })

  test('hands a decoder message to the retired-value hint', () => {
    const hints: DecodeHints = { ...NO_HINTS, retiredValueLines: (lines) => [...lines, 'hint'] }
    const [problem] = collectDecodeProblems(issueOf({ name: 1 }), hints)
    expect(problem?.kind === 'decoder-message' && problem.lines.at(-1)).toBe('hint')
  })
})

describe('a retired discriminant value', () => {
  const Tracker = Schema.Union([
    Schema.Struct({ provider: Schema.Literal('alpha'), id: Schema.String }),
    Schema.Struct({ provider: Schema.Literal('beta'), id: Schema.String }),
  ])
  const Holder = Schema.Struct({ trackers: Schema.Array(Tracker) })

  test('hands the discriminant, the value, its place and the document to the hint', () => {
    const document = { trackers: [{ provider: 'gamma', id: 'x' }] }
    const result = Schema.decodeUnknownResult(Holder, { reportInput: true, errors: 'all' })(
      document
    )
    if (!Result.isFailure(result)) throw new Error('expected a decode failure')
    const hints: DecodeHints = {
      ...NO_HINTS,
      retiredDiscriminantValue: (discriminant, value, segments, seen) =>
        `${discriminant}=${value} at ${segments.join('.')} in ${seen === document}`,
    }
    const [finding] = collectDecodeProblems(result.failure.issue, hints, document)
    expect(finding?.kind === 'unknown-discriminant' && finding.migration).toBe(
      'provider=gamma at trackers.0 in true'
    )
  })
})
