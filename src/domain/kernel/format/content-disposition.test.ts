/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { contentDispositionFileName } from './content-disposition'

describe('contentDispositionFileName', () => {
  test('reads a quoted and an unquoted filename', () => {
    expect(contentDispositionFileName('attachment; filename="starter-commandes-fr.tar.gz"')).toBe(
      'starter-commandes-fr.tar.gz'
    )
    expect(contentDispositionFileName('attachment; filename=crm.tar.gz')).toBe('crm.tar.gz')
  })

  test('prefers filename* and decodes it', () => {
    expect(
      contentDispositionFileName(
        'attachment; filename="fallback.tar.gz"; filename*=UTF-8\'\'commandes%20%C3%A9t%C3%A9.tar.gz'
      )
    ).toBe('commandes été.tar.gz')
  })

  test('strips path components and control characters', () => {
    expect(contentDispositionFileName('attachment; filename="../../etc/crm.tar.gz"')).toBe(
      'crm.tar.gz'
    )
    const bell = String.fromCodePoint(7)
    expect(contentDispositionFileName(`attachment; filename=C:\\temp\\evil${bell}.tgz`)).toBe(
      'evil.tgz'
    )
  })

  test('answers undefined for nothing usable', () => {
    expect(contentDispositionFileName(null)).toBeUndefined()
    expect(contentDispositionFileName('inline')).toBeUndefined()
    expect(contentDispositionFileName('attachment; filename=".."')).toBeUndefined()
    expect(contentDispositionFileName('attachment; filename=""')).toBeUndefined()
  })

  test('falls back to filename when filename* does not decode', () => {
    expect(
      contentDispositionFileName("attachment; filename*=UTF-8''%E0%A4%A; filename=ok.tar.gz")
    ).toBe('ok.tar.gz')
  })
})
