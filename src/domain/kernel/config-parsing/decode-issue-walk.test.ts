/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Result, Schema } from 'effect'
import { walkDecodeIssue } from './decode-issue-walk'

const Text = Schema.Struct({
  type: Schema.Literal('text'),
  content: Schema.optional(Schema.String),
})
const Image = Schema.Struct({ type: Schema.Literal('image'), src: Schema.String })
const Root = Schema.Struct({ items: Schema.Array(Schema.Union([Text, Image])) })

const issueOf = (value: unknown) => {
  const result = Schema.decodeUnknownResult(Root, {
    onExcessProperty: 'error',
    reportInput: true,
    errors: 'all',
  })(value)
  if (!Result.isFailure(result)) throw new Error('expected a decode failure')
  return result.failure.issue
}

describe('walkDecodeIssue', () => {
  test('reports an unknown key once, on the member its discriminant names', () => {
    const findings = walkDecodeIssue(issueOf({ items: [{ type: 'text', tag: 'h1' }] }))
    expect(findings).toEqual([
      {
        kind: 'excess-property',
        key: 'tag',
        segments: ['items', 0],
        accepted: ['type', 'content'],
        discriminant: 'text',
      },
    ])
  })

  test('names the legal discriminant values when every member was pruned', () => {
    const [finding] = walkDecodeIssue(issueOf({ items: [{ type: 'video' }] }))
    expect(finding?.kind).toBe('unknown-discriminant')
    expect(finding?.kind === 'unknown-discriminant' && finding.accepted).toEqual(['text', 'image'])
  })

  test('carries a missing key as a decoder leaf in the chosen member', () => {
    const findings = walkDecodeIssue(issueOf({ items: [{ type: 'image' }] }))
    expect(findings.map((finding) => finding.kind)).toEqual(['decoder-leaf'])
    expect(findings[0]?.segments).toEqual(['items', 0, 'src'])
  })
})
