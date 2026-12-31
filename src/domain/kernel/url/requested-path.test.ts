/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { requestedPath } from './requested-path'

describe('requestedPath', () => {
  test('decodes the path a visitor typed', () => {
    expect(requestedPath('http://localhost:3000/caf%C3%A9')).toBe('/café')
  })

  test('drops the query string and the fragment', () => {
    expect(requestedPath('http://localhost:3000/about?ref=mail#team')).toBe('/about')
  })

  test('names a path that does not decode as it arrived', () => {
    expect(requestedPath('http://localhost:3000/100%')).toBe('/100%')
  })

  test('decodes markup to markup — escaping is the caller’s job', () => {
    expect(requestedPath('http://localhost:3000/%3Cimg%3E')).toBe('/<img>')
  })
})
