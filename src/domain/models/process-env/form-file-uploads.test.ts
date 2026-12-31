/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { FORM_FILE_UPLOADS_VAR, parseFormFileUploads } from './form-file-uploads'

describe('SOVRIUM_FORM_FILE_UPLOADS', () => {
  test('is on when unset, off with off', () => {
    expect(parseFormFileUploads(undefined)).toEqual({ ok: true, on: true })
    expect(parseFormFileUploads('off')).toEqual({ ok: true, on: false })
  })

  test('refuses another value, naming the variable', () => {
    const reading = parseFormFileUploads('no')
    expect(!reading.ok && reading.refusal).toContain(`${FORM_FILE_UPLOADS_VAR}: "no"`)
  })
})
