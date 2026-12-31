/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FormSaveAndResumeSchema } from './save-and-resume'

describe('FormSaveAndResumeSchema', () => {
  test('accepts enabled alone (the expiry default applies at runtime)', () => {
    const decoded = Schema.decodeSync(FormSaveAndResumeSchema)({ enabled: true })
    expect(decoded.enabled).toBe(true)
    expect(decoded.expiresIn).toBeUndefined()
  })

  test('accepts an expiry in minutes, hours or days', () => {
    for (const expiresIn of ['90m', '72h', '14d', '30 d']) {
      const decoded = Schema.decodeSync(FormSaveAndResumeSchema)({
        enabled: true,
        expiresIn,
      })
      expect(decoded.expiresIn).toBe(expiresIn)
    }
  })

  test('rejects an expiry with no unit or an unknown unit', () => {
    for (const expiresIn of ['30', '2w', 'tomorrow', '1.5d']) {
      expect(() =>
        Schema.decodeSync(FormSaveAndResumeSchema)({ enabled: true, expiresIn })
      ).toThrow()
    }
  })

  test('requires enabled', () => {
    expect(() => Schema.decodeUnknownSync(FormSaveAndResumeSchema)({ expiresIn: '7d' })).toThrow()
  })

  test('accepts autosave beside enabled', () => {
    const decoded = Schema.decodeSync(FormSaveAndResumeSchema)({ enabled: true, autosave: true })
    expect(decoded.autosave).toBe(true)
  })

  test('rejects a non-boolean autosave', () => {
    expect(() =>
      Schema.decodeUnknownSync(FormSaveAndResumeSchema)({ enabled: true, autosave: 'yes' })
    ).toThrow()
  })
})
