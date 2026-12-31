/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isSecondStorageKeySpelling } from '@/domain/kernel/identity/storage-key'
import { providerSpellings, secondSpellingPattern } from './key-spelling-catalog'

/** SQL `lower(key) like pattern`, ASCII-folded as SQLite folds it, for a pattern holding `%` only. */
const likeMatches = (key: string, pattern: string): boolean => {
  const source = pattern
    .split('%')
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*')
  return new RegExp(`^${source}$`, 's').test(key.replace(/[A-Z]/g, (c) => c.toLowerCase()))
}

describe('secondSpellingPattern', () => {
  test('keeps plain ASCII, lower-cased, and turns every other run into one wildcard', () => {
    expect(secondSpellingPattern('Briefs/Q1-Menu.txt')).toBe('br%e%/q1-me%u.%x%')
    expect(secondSpellingPattern('b%c_d\\e')).toBe('b%c%d%e')
  })

  test('leaves out the letters other characters fold onto', () => {
    expect(secondSpellingPattern('Kit')).toBe('%')
    expect(secondSpellingPattern('safety.pdf')).toBe('%e%y.pd%')
  })

  test('no character but the verbatim one itself folds onto a character kept verbatim', () => {
    const verbatim = new Set(Array.from('bcdeghjmopqruvwxyz0123456789 ./-'))
    const foldsOntoVerbatim = Array.from({ length: 0xff_ff - 0x7f }, (_, offset) => offset + 0x80)
      .filter((point) => point < 0xd8_00 || point > 0xdf_ff)
      .map((point) => String.fromCodePoint(point))
      .filter((character) => secondSpellingPattern(character) !== '%')
    expect(foldsOntoVerbatim).toEqual([])
    expect(
      Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ').filter(
        (letter) => secondSpellingPattern(letter) !== '%' && !verbatim.has(letter.toLowerCase())
      )
    ).toEqual([])
  })

  test('every second spelling of a key matches the pattern built from it', () => {
    const pairs: readonly (readonly [string, string])[] = [
      ['briefs/café-menu.txt', 'briefs/café-menu.txt'],
      ['briefs/café-menu.txt', 'briefs/café-menu.txt'],
      ['briefs/Q1-Client-Brief.txt', 'briefs/q1-client-brief.txt'],
      ['Key.txt', 'key.txt'],
      ['key.txt', 'Key.txt'],
      ['İtem.txt', 'i̇tem.txt'],
      ['ΟΔΟΣ.txt', 'οδοσ.txt'],
      // Upper-casing reaches these: a stored key written with them is found
      // by its ASCII spelling, which a case-insensitive disk resolves onto it.
      ['briefſ/Q1-Client-Brief.txt', 'briefs/q1-client-brief.txt'],
      ['\u212Aey.txt', 'key.txt'],
      ['straße.txt', 'strasse.txt'],
      ['\uFB01le.txt', 'file.txt'],
      ['\uFB06op.txt', 'stop.txt'],
      ['\u0149ote.txt', '\u02BCnote.txt'],
      ['\u1E9A.txt', 'a\u02BE.txt'],
      // Folding composes these: the upper-case letter and its mark have no
      // precomposed form, the lower-case pair does, and that is what is stored.
      ['\u01F0.txt', 'J\u030C.txt'],
      ['\u1E97.txt', 'T\u0308.txt'],
      ['\u1E98.txt', 'W\u030A.txt'],
    ]
    for (const [stored, candidate] of pairs) {
      expect(isSecondStorageKeySpelling(stored, candidate, { caseInsensitive: true })).toBe(true)
      expect(likeMatches(stored, secondSpellingPattern(candidate))).toBe(true)
    }
  })

  test('narrows the catalog: an unrelated key does not match', () => {
    expect(
      likeMatches('briefs/other.txt', secondSpellingPattern('briefs/q1-client-brief.txt'))
    ).toBe(false)
  })
})

describe('providerSpellings', () => {
  test('matches the provider name whatever its case or surrounding space', () => {
    expect(providerSpellings(' S3 ').name).toBe('s3')
    expect(providerSpellings('Local').name).toBe('local')
  })

  test('also matches the claim a writer holds for that provider while its bytes are stored', () => {
    const { claimPattern } = providerSpellings('S3')
    expect(claimPattern).toBe('claim:s3:%')
    expect(likeMatches('claim:s3:6f1c0b2e-6a43-4c5f-9f0e-2c0a4b1d9e77', claimPattern)).toBe(true)
    expect(likeMatches('claim:s3x:6f1c', claimPattern)).toBe(false)
    expect(likeMatches('claim:local:6f1c', claimPattern)).toBe(false)
  })

  test('escapes the LIKE metacharacters a provider name could hold', () => {
    expect(providerSpellings('my_store').claimPattern).toBe('claim:my\\_store:%')
  })
})
