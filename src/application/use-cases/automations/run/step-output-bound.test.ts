/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { jsonByteLength, jsonByteLengthAfterAppend, withinOutputBound } from './step-output-bound'

const exact = (value: unknown): number => Buffer.byteLength(JSON.stringify(value) ?? '', 'utf8')

describe('jsonByteLength', () => {
  test.each([
    ['a plain object', { note: 'N'.repeat(10), count: 3, skipped: undefined }],
    ['text outside ASCII', { label: 'Étiquette — 東京 🚚' }],
    ['an array with holes of undefined', [1, undefined, 'x']],
    ['a date', { at: new Date(0) }],
    ['a number', 42],
    ['nothing', undefined],
  ])('measures %s as the UTF-8 length of its JSON text', (_name, value) => {
    expect(jsonByteLength(value)).toBe(exact(value))
  })

  test('measures a value from its children already measured, exactly', () => {
    const item = { note: 'é'.repeat(50) }
    jsonByteLength(item)
    const output = { results: [item, item], iterations: 2, label: 'ünï' }
    jsonByteLength(output.results)
    expect(jsonByteLength(output)).toBe(exact(output))
  })
})

describe('jsonByteLengthAfterAppend', () => {
  test('sizes an array as it grows, item by item, as its JSON text', () => {
    const grown = [{ a: 'x' }, { error: 'refusé' }, 'texte', { b: [1, 2] }].reduce<unknown[]>(
      (prior, item) => {
        const next = [...prior, item]
        expect(jsonByteLengthAfterAppend(next, prior, next)).toBe(exact(next))
        return next
      },
      []
    )
    expect(jsonByteLength({ results: grown, failed: 0 })).toBe(exact({ results: grown, failed: 0 }))
  })
})

describe('withinOutputBound', () => {
  test('leaves an output within the bound untouched, the same outcome', () => {
    const outcome = { status: 'success' as const, output: { note: 'N'.repeat(100) } }
    expect(withinOutputBound(65_536, 'renderNote', outcome)).toBe(outcome)
  })

  test('fails a step past the bound, naming it, and drops its output', () => {
    const output = { note: 'N'.repeat(100_000) }
    const failed = withinOutputBound(65_536, 'renderNote', {
      status: 'success',
      output,
      pause: true,
    })
    expect(failed).toEqual({
      status: 'failure',
      error: `Step 'renderNote' returned ${String(exact(output))} bytes of output, more than one step may keep (65536, SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES).`,
    })
  })

  test('an output exactly at the bound is kept', () => {
    const output = { n: 'x'.repeat(65_536 - exact({ n: '' })) }
    expect(exact(output)).toBe(65_536)
    expect(withinOutputBound(65_536, 'edge', { status: 'success', output }).status).toBe('success')
  })
})
