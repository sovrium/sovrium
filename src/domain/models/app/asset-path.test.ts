/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AssetPathSchema } from './asset-path'

describe('AssetPathSchema', () => {
  const decode = Schema.decodeUnknownSync(AssetPathSchema)

  test('accepts a relative path inside the project', () => {
    expect(decode('templates/invoice.html')).toBe('templates/invoice.html')
    expect(decode('fonts/Inter.woff2')).toBe('fonts/Inter.woff2')
  })

  test.each([
    ['an absolute path', '/etc/passwd'],
    ['a parent segment', '../secrets/invoice.html'],
    ['a parent segment in the middle', 'templates/../../secrets.html'],
    ['a dot segment', './templates/invoice.html'],
    ['an empty segment', 'templates//invoice.html'],
    ['a backslash', 'templates\\invoice.html'],
    ['a drive letter', 'C:/templates/invoice.html'],
    ['a home shorthand', '~/invoice.html'],
    ['an empty string', ''],
  ])('refuses %s', (_label, path) => {
    expect(() => decode(path)).toThrow(/relative to the config directory/)
  })

  test('names the refused path, a path into a shared folder included', () => {
    expect(() => decode('../../brand-kit/templates/invoice.html')).toThrow(
      '"../../brand-kit/templates/invoice.html"'
    )
  })
})
