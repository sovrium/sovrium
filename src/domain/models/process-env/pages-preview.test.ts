/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { areDraftLanguagesServed, parsePagesPreviewEnv } from './pages-preview'

const served = (value: string | undefined): boolean =>
  areDraftLanguagesServed(parsePagesPreviewEnv({ PAGES_PREVIEW_DRAFT_LANGUAGES: value }))

describe('areDraftLanguagesServed', () => {
  test('serves drafts only for true, in any letter case', () => {
    expect(served('true')).toBe(true)
    expect(served(' TRUE ')).toBe(true)
  })

  test('serves them to nobody when unset, empty or any other value', () => {
    expect(served(undefined)).toBe(false)
    expect(served('')).toBe(false)
    expect(served('1')).toBe(false)
    expect(served('false')).toBe(false)
  })
})
