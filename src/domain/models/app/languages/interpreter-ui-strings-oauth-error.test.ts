/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { INTERPRETER_UI_STRINGS } from './interpreter-ui-strings'
import { OAUTH_ERROR_UI_STRINGS } from './interpreter-ui-strings-oauth-error'

/** The `{name}` placeholders a catalogue string names, sorted. */
const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

describe('OAUTH_ERROR_UI_STRINGS', () => {
  test('is part of the interpreter catalogue, entry for entry', () => {
    const missing = Object.entries(OAUTH_ERROR_UI_STRINGS)
      .filter(([key, catalog]) => INTERPRETER_UI_STRINGS[key] !== catalog)
      .map(([key]) => key)
    expect(missing).toEqual([])
  })

  test('every key sits under oauthError and ships English and French', () => {
    const incomplete = Object.entries(OAUTH_ERROR_UI_STRINGS)
      .filter(
        ([key, catalog]) => !key.startsWith('oauthError.') || !catalog['en'] || !catalog['fr']
      )
      .map(([key]) => key)
    expect(incomplete).toEqual([])
  })

  test('French carries exactly the placeholders of English', () => {
    const mismatched = Object.entries(OAUTH_ERROR_UI_STRINGS)
      .filter(
        ([, catalog]) =>
          placeholders(catalog['fr'] ?? '').join() !== placeholders(catalog['en'] ?? '').join()
      )
      .map(([key]) => key)
    expect(mismatched).toEqual([])
  })

  test('no English string calls an application verified', () => {
    const claims = Object.entries(OAUTH_ERROR_UI_STRINGS)
      .filter(([, catalog]) => /(?<!un)verified/i.test(catalog['en'] ?? ''))
      .map(([key]) => key)
    expect(claims).toEqual([])
  })

  test('the suspended refusal names the administrator, never a support desk', () => {
    const suspended = OAUTH_ERROR_UI_STRINGS['oauthError.accountSuspended']
    expect(suspended?.['en']).toMatch(/administrator/)
    expect(suspended?.['en']).not.toMatch(/support/i)
  })
})
