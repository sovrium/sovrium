/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  errorCodeUnionOf,
  evaluateErrorEnvelope,
  runErrorEnvelopeDrift,
} from './check-error-envelope-drift'

describe('Error Envelope Drift', () => {
  test('the tree passes, and the outside-table codes are declared', () => {
    const outcome = runErrorEnvelopeDrift()
    expect(outcome.ok).toBe(true)
  })

  test('the union is read from the AST: members only, never a comment', () => {
    const text = [
      '// | "COMMENTED_OUT"',
      "export type ErrorCode =\n  | 'NOT_FOUND'\n  | 'SOURCE_UNAVAILABLE'",
      "type Other = 'IGNORED'",
    ].join('\n')
    expect(errorCodeUnionOf(text)).toEqual(['NOT_FOUND', 'SOURCE_UNAVAILABLE'])
  })

  test('a sanitizer code the envelope does not declare fails', () => {
    const outcome = evaluateErrorEnvelope({
      sanitizerCodes: ['NOT_FOUND', 'SOURCE_REFUSED_WRITE'],
      apiErrorCodes: ['NOT_FOUND'],
      envelopeCodes: ['NOT_FOUND'],
    })
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('SOURCE_REFUSED_WRITE: answered by the sanitizer')
  })

  test('an ApiErrorCode value the envelope does not declare fails', () => {
    const outcome = evaluateErrorEnvelope({
      sanitizerCodes: [],
      apiErrorCodes: ['SOURCE_UNAVAILABLE'],
      envelopeCodes: ['NOT_FOUND'],
    })
    expect(outcome.report).toContain('SOURCE_UNAVAILABLE: a value of ApiErrorCode')
  })

  test('a known undeclared code passes until it is declared, then its row is stale', () => {
    const known = new Map([['SMS_UNAVAILABLE', 'why']])
    const input = { sanitizerCodes: ['SMS_UNAVAILABLE'], apiErrorCodes: [], envelopeCodes: [] }
    expect(evaluateErrorEnvelope(input, known).ok).toBe(true)
    const declared = evaluateErrorEnvelope({ ...input, envelopeCodes: ['SMS_UNAVAILABLE'] }, known)
    expect(declared.ok).toBe(false)
    expect(declared.report).toContain('remove it from KNOWN_UNDECLARED_CODES')
  })
})
