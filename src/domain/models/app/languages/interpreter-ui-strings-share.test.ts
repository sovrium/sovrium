/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { INTERPRETER_UI_STRINGS } from './interpreter-ui-strings'
import { SHARE_UI_STRINGS } from './interpreter-ui-strings-share'

/** The `{name}` placeholders a catalogue string names, sorted. */
const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

describe('SHARE_UI_STRINGS', () => {
  test('is part of the interpreter catalogue, entry for entry', () => {
    const missing = Object.entries(SHARE_UI_STRINGS)
      .filter(([key, catalog]) => INTERPRETER_UI_STRINGS[key] !== catalog)
      .map(([key]) => key)
    expect(missing).toEqual([])
  })

  test('every key ships English and French', () => {
    const incomplete = Object.entries(SHARE_UI_STRINGS)
      .filter(([, catalog]) => !catalog['en'] || !catalog['fr'])
      .map(([key]) => key)
    expect(incomplete).toEqual([])
  })

  test('the line a recipient reads names her level', () => {
    expect(SHARE_UI_STRINGS['share.sharedWithYou']).toEqual({
      en: 'Shared with you · {level}',
      fr: 'Partagé avec vous · {level}',
    })
  })

  test('the dialog names its record in each language', () => {
    expect(SHARE_UI_STRINGS['share.title']).toEqual({
      en: 'Share “{label}”',
      fr: 'Partager « {label} »',
    })
  })

  test('every refusal code the share routes answer has its words', () => {
    const codes = [
      'share_recipient_unknown',
      'share_recipient_self',
      'share_level_too_high',
      'share_expiry_invalid',
      'share_limit_reached',
      'share_chain_too_long',
      'share_exists',
    ]
    expect(codes.filter((code) => SHARE_UI_STRINGS[`share.error.${code}`] === undefined)).toEqual(
      []
    )
  })

  test('every placeholder the English names, the French names too', () => {
    const drifted = Object.entries(SHARE_UI_STRINGS)
      .filter(([, c]) => placeholders(c['en'] ?? '').join() !== placeholders(c['fr'] ?? '').join())
      .map(([key]) => key)
    expect(drifted).toEqual([])
  })
})
