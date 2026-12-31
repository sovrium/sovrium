/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { MAX_ERROR_LENGTH } from './error-truncation'
import { maskSecretText, redactString } from './redacted-text'
import type { App } from '@/domain/models/app'

const app = {
  name: 'badge-desk',
  env: [{ key: 'PRINTER_TOKEN', default: 'prn-live-4c81e7' }],
} as unknown as App

const LONG = `${'x'.repeat(MAX_ERROR_LENGTH)} prn-live-4c81e7`

describe('maskSecretText', () => {
  test('masks a configured secret, from its default or the environment, and keeps the rest whole', () => {
    expect(maskSecretText('refused token prn-live-4c81e7', app, {})).toBe('refused token ***')
    expect(maskSecretText('refused token prn-9', app, { PRINTER_TOKEN: 'prn-9' })).toBe(
      'refused token prn-9'
    )
    expect(maskSecretText('refused prn-other-1', app, { PRINTER_TOKEN: 'prn-other-1' })).toBe(
      'refused ***'
    )
    expect(maskSecretText(LONG, app, {})).toBe(`${'x'.repeat(MAX_ERROR_LENGTH)} ***`)
  })
})

describe('redactString', () => {
  test('masks the secrets first, then a failed query’s values, then caps the length', () => {
    expect(redactString('Failed query: insert into "a" values ($1)\nparams: Noé', app, {})).toBe(
      'Failed query: insert into "a" values ($1)\nparams: [redacted]'
    )
    expect(redactString(LONG, app, {})).toBe(`${'x'.repeat(MAX_ERROR_LENGTH)}… (truncated)`)
  })
})
