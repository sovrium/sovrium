/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  CLIENT_METADATA_BOUND_WORDS,
  clientMetadataBreach,
  codePointCount,
  isClientNameWithinBounds,
} from './oauth-client-metadata-validation'

const CALLBACK = 'http://127.0.0.1:33418/callback'

describe('isClientNameWithinBounds', () => {
  test('keeps a name of exactly 100 characters and refuses one of 101', () => {
    expect(isClientNameWithinBounds('a'.repeat(100))).toBe(true)
    expect(isClientNameWithinBounds('a'.repeat(101))).toBe(false)
  })

  test('counts code points: 100 astral characters are kept, 101 are not', () => {
    const astral = '😀'.repeat(100)
    expect(astral.length).toBe(200)
    expect(codePointCount(astral)).toBe(100)
    expect(isClientNameWithinBounds(astral)).toBe(true)
    expect(isClientNameWithinBounds(`${astral}😀`)).toBe(false)
  })

  test('counts after trimming', () => {
    expect(isClientNameWithinBounds(`  ${'a'.repeat(100)}  `)).toBe(true)
  })

  test('refuses a control character anywhere, line breaks and tabs included', () => {
    expect(isClientNameWithinBounds('Atelier\nApproved')).toBe(false)
    expect(isClientNameWithinBounds('Atelier\tSync')).toBe(false)
    expect(isClientNameWithinBounds('Atelier\u0085Sync')).toBe(false)
    expect(isClientNameWithinBounds('Atelier\u007FSync')).toBe(false)
    expect(isClientNameWithinBounds('Atelier Sync\n')).toBe(false)
  })

  test('refuses every text-direction override and isolate', () => {
    const disguising = [
      0x20_2a, 0x20_2b, 0x20_2c, 0x20_2d, 0x20_2e, 0x20_66, 0x20_67, 0x20_68, 0x20_69,
    ]
    for (const codePoint of disguising) {
      expect(isClientNameWithinBounds(`Claude ${String.fromCodePoint(codePoint)}exe`)).toBe(false)
    }
  })

  test('keeps an accented or non-Latin name, and a blank one counts as no name', () => {
    expect(isClientNameWithinBounds('Hélène — Agenda 日本')).toBe(true)
    expect(isClientNameWithinBounds('   ')).toBe(true)
    expect(isClientNameWithinBounds('')).toBe(true)
  })
})

describe('clientMetadataBreach', () => {
  test('answers nothing for metadata within every bound', () => {
    expect(
      clientMetadataBreach({
        client_name: 'Atelier Sync',
        redirect_uris: Array.from({ length: 10 }, (_, i) => `${CALLBACK}/${String(i)}`),
        logo_uri: `https://sync.example/${'a'.repeat(2000)}`,
      })
    ).toBeUndefined()
  })

  test('names the name field', () => {
    expect(clientMetadataBreach({ client_name: 'Claude ‮exe' })).toBe('client_name')
  })

  test('refuses an eleventh redirect URI, one past 2048 characters, or a host past 253', () => {
    expect(
      clientMetadataBreach({ redirect_uris: Array.from({ length: 11 }, () => CALLBACK) })
    ).toBe('redirect_uris')
    expect(clientMetadataBreach({ redirect_uris: [`${CALLBACK}?p=${'a'.repeat(2048)}`] })).toBe(
      'redirect_uris'
    )
    const longHost = `${'a'.repeat(60)}.`.repeat(5).slice(0, 254)
    expect(clientMetadataBreach({ redirect_uris: [`https://${longHost}/cb`] })).toBe(
      'redirect_uris'
    )
  })

  test('refuses each address field past 2048 characters', () => {
    for (const field of ['client_uri', 'logo_uri', 'policy_uri', 'tos_uri'] as const) {
      expect(clientMetadataBreach({ [field]: `https://x.example/${'a'.repeat(2048)}` })).toBe(field)
    }
  })

  test('leaves a field of another type to the library', () => {
    expect(clientMetadataBreach({ client_name: 42, redirect_uris: 'not-a-list' })).toBeUndefined()
  })

  test('its words never repeat the refused value', () => {
    for (const words of Object.values(CLIENT_METADATA_BOUND_WORDS)) {
      expect(words).not.toContain('exe')
      expect(words.length).toBeLessThan(200)
    }
  })
})
