/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  isAttachmentFieldType,
  isSingleAttachmentFieldType,
  isUserReferenceFieldType,
} from './field-type-classifier-service'

describe('isAttachmentFieldType', () => {
  test('admits both declared attachment types and the `attachment` alias', () => {
    expect(isAttachmentFieldType('single-attachment')).toBe(true)
    expect(isAttachmentFieldType('multiple-attachments')).toBe(true)
    expect(isAttachmentFieldType('attachment')).toBe(true)
  })

  test('refuses every other type', () => {
    expect(isAttachmentFieldType('url')).toBe(false)
    expect(isAttachmentFieldType('json')).toBe(false)
  })
})

describe('isSingleAttachmentFieldType', () => {
  test('admits the single-value attachment types', () => {
    expect(isSingleAttachmentFieldType('single-attachment')).toBe(true)
    expect(isSingleAttachmentFieldType('attachment')).toBe(true)
  })

  test('refuses `multiple-attachments`, which stores a list', () => {
    expect(isSingleAttachmentFieldType('multiple-attachments')).toBe(false)
  })
})

describe('isUserReferenceFieldType', () => {
  test('admits `user` and the three authorship types', () => {
    for (const type of ['user', 'created-by', 'updated-by', 'deleted-by']) {
      expect(isUserReferenceFieldType(type)).toBe(true)
    }
  })

  test('refuses relationship and text types', () => {
    expect(isUserReferenceFieldType('relationship')).toBe(false)
    expect(isUserReferenceFieldType('single-line-text')).toBe(false)
  })
})
