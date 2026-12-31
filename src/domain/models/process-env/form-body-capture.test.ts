/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isFormBodyCaptureAllowed } from './form-body-capture'

describe('isFormBodyCaptureAllowed', () => {
  test('allows only the exact value true', () => {
    expect(isFormBodyCaptureAllowed({ ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED: 'true' })).toBe(true)
  })

  test('refuses unset, empty and any other value', () => {
    expect(isFormBodyCaptureAllowed({})).toBe(false)
    expect(isFormBodyCaptureAllowed({ ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED: '' })).toBe(false)
    expect(isFormBodyCaptureAllowed({ ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED: 'TRUE' })).toBe(false)
    expect(isFormBodyCaptureAllowed({ ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED: '1' })).toBe(false)
  })
})
