/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Result, Schema } from 'effect'
import {
  isStructuredDataToggleShape,
  StructuredDataFieldSchema,
  StructuredDataSynthesisSchema,
} from './structured-data-synthesis'

const decodeField = Schema.decodeUnknownResult(StructuredDataFieldSchema)

describe('StructuredDataSynthesisSchema', () => {
  test('accepts the four keys', () => {
    const toggle = {
      enabled: true,
      type: 'Article' as const,
      breadcrumbs: false,
      organization: 'Acme',
    }
    expect(Schema.decodeSync(StructuredDataSynthesisSchema)(toggle)).toEqual(toggle)
  })
})

describe('StructuredDataFieldSchema', () => {
  test('accepts a well-formed toggle', () => {
    expect(Result.isSuccess(decodeField({ enabled: true, type: 'TechArticle' }))).toBe(true)
  })

  test('refuses a toggle with an unknown type or mistyped keys', () => {
    expect(Result.isFailure(decodeField({ enabled: true, type: 'Book' }))).toBe(true)
    expect(Result.isFailure(decodeField({ enabled: true, breadcrumbs: 'no' }))).toBe(true)
    expect(Result.isFailure(decodeField({ enabled: true, organization: 2024 }))).toBe(true)
  })

  test('passes authored JSON-LD through', () => {
    expect(Result.isSuccess(decodeField({ '@type': 'Product', name: 'Widget' }))).toBe(true)
    expect(Result.isSuccess(decodeField([{ '@type': 'Product' }]))).toBe(true)
  })
})

describe('isStructuredDataToggleShape', () => {
  test('is true only for an object carrying enabled', () => {
    expect(isStructuredDataToggleShape({ enabled: false })).toBe(true)
    expect(isStructuredDataToggleShape({ '@type': 'Thing' })).toBe(false)
    expect(isStructuredDataToggleShape([])).toBe(false)
    expect(isStructuredDataToggleShape(null)).toBe(false)
  })
})
