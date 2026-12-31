/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { ANSWER_CEILING_BYTES, compactJson, utf8Bytes } from '@/domain/kernel/format/answer-window'
import { fitOperationResult, unservedToolRefusal } from './config-mcp-operation-answers'
import type { EditOperationResult } from '@/domain/models/api/config'

/** A name of `length` characters, two bytes each in UTF-8. */
const wide = (length: number): string => 'é'.repeat(length)

/** The largest summary the result schema allows: 500 bytes. */
const SUMMARY = wide(250)

const bytesOf = (value: unknown): number => utf8Bytes(compactJson(value))

describe('fitOperationResult: the largest result the operation bounds allow fits one answer', () => {
  test('done with 50 changed parts of 60-character names, which alone would not fit', () => {
    const result: EditOperationResult = {
      status: 'done',
      summary: SUMMARY,
      changed: Array.from({ length: 50 }, () => ({
        kind: 'field' as const,
        name: wide(60),
        entity: wide(60),
        showMe: `/${'a'.repeat(60)}`,
      })),
      live: false,
      waitsFor: 'restart',
      showMe: `/${'a'.repeat(60)}`,
    }
    expect(bytesOf(result)).toBeGreaterThan(ANSWER_CEILING_BYTES)
    const fitted = fitOperationResult(result) as {
      readonly changed: ReadonlyArray<unknown>
      readonly partial: { readonly total: number; readonly how: string }
    }
    expect(bytesOf(fitted)).toBeLessThanOrEqual(ANSWER_CEILING_BYTES)
    expect(fitted.partial.total).toBe(50)
    expect(fitted.changed.length).toBeGreaterThan(0)
    expect(fitted.changed).toEqual(result.changed.slice(0, fitted.changed.length))
  })

  test('found with 10 places of 60-character names', () => {
    const result: EditOperationResult = {
      status: 'found',
      summary: SUMMARY,
      places: Array.from({ length: 10 }, () => ({
        kind: 'field' as const,
        name: wide(60),
        entity: wide(60),
        showMe: `/${'a'.repeat(60)}`,
      })),
    }
    expect(bytesOf(fitOperationResult(result))).toBeLessThanOrEqual(ANSWER_CEILING_BYTES)
  })

  test('refused with five 60-character suggestions is answered as it is', () => {
    const result: EditOperationResult = {
      status: 'refused',
      reason: 'unknown-name',
      summary: SUMMARY,
      suggestions: Array.from({ length: 5 }, () => wide(60)),
    }
    expect(fitOperationResult(result)).toEqual(result)
    expect(bytesOf(result)).toBeLessThanOrEqual(ANSWER_CEILING_BYTES)
  })

  test('a result that fits is answered as it is, with no partial', () => {
    const result: EditOperationResult = {
      status: 'done',
      summary: 'Added Phone.',
      changed: [],
      live: true,
    }
    expect(fitOperationResult(result)).toEqual(result)
  })
})

describe('unservedToolRefusal', () => {
  const served = ['config_read', 'config_validate', 'config_schema', 'config_status'].map(
    (suffix) => ({ name: `crm_${suffix}`, suffix })
  )
  const withheld = [{ name: 'crm_config_write_file', suffix: 'config_write_file' }]

  test('a name nothing answers to is unknown-name, nearest served tools first', () => {
    const refusal = unservedToolRefusal('studio_config_read', { served, withheld })
    expect(refusal).toMatchObject({ status: 'refused', reason: 'unknown-name' })
    expect(refusal.status === 'refused' && refusal.suggestions?.[0]).toBe('crm_config_read')
    expect(refusal.summary).toContain('studio_config_read')
  })

  test('a tool served only when changing the app is switched on is not-allowed-here', () => {
    const refusal = unservedToolRefusal('crm_config_write_file', { served, withheld })
    expect(refusal).toMatchObject({ status: 'refused', reason: 'not-allowed-here' })
  })

  test('a very long name keeps the summary within its 500 bytes', () => {
    const refusal = unservedToolRefusal(wide(2000), { served, withheld })
    expect(utf8Bytes(refusal.summary)).toBeLessThanOrEqual(500)
    expect(refusal.status === 'refused' && (refusal.suggestions?.length ?? 0)).toBeLessThanOrEqual(
      5
    )
  })
})
