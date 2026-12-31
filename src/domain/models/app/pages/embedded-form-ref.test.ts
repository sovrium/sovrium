/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { FORM_REF_HOST_TYPES } from './components/component-types/component-type-union'
import { readEmbeddedFormRef } from './embedded-form-ref'

describe('FORM_REF_HOST_TYPES', () => {
  test('is derived from the schema: every type declaring formRef, and only those', () => {
    expect([...FORM_REF_HOST_TYPES].toSorted()).toEqual(['dialog', 'form', 'questionnaire'])
  })
})

describe('readEmbeddedFormRef', () => {
  test('reads the formRef a form embeds', () => {
    expect(readEmbeddedFormRef({ type: 'form', formRef: 'contact' })).toBe('contact')
  })

  test('reads the formRef a dialog embeds', () => {
    expect(readEmbeddedFormRef({ type: 'dialog', formRef: 'new-client' })).toBe('new-client')
  })

  test('ignores a formRef key on a type whose schema does not declare it', () => {
    expect(readEmbeddedFormRef({ type: 'container', formRef: 'contact' })).toBeUndefined()
  })

  test('ignores a host without a string formRef, and non-objects', () => {
    expect(readEmbeddedFormRef({ type: 'form' })).toBeUndefined()
    expect(readEmbeddedFormRef({ type: 'dialog', formRef: 3 })).toBeUndefined()
    expect(readEmbeddedFormRef(null)).toBeUndefined()
    expect(readEmbeddedFormRef('form')).toBeUndefined()
  })
})
