/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isPosixShellWordSafe, quotePosixShellWord } from './posix-shell-word'

/** What the real `/bin/sh` hands a program for a line of quoted words, one value each. */
const shellWords = (words: readonly string[]): readonly string[] => {
  const result = Bun.spawnSync(['/bin/sh', '-c', `set -- ${words.join(' ')}; printf '%s\\0' "$@"`])
  expect(result.exitCode).toBe(0)
  const text = new TextDecoder().decode(result.stdout)
  return text.split('\u0000').slice(0, -1)
}

const CORPUS: readonly string[] = [
  '',
  'plain',
  'two words',
  "l'atelier",
  "''",
  "'",
  '"dit"',
  'back\\slash',
  '\\',
  '$(id)',
  '${HOME}',
  '$HOME',
  '`whoami`',
  'a;b',
  'a|b',
  'a&b',
  '*',
  '?',
  '[a-z]',
  '~',
  '~root',
  'line one\nline two',
  '\n',
  'tab\there',
  '-rf',
  '--',
  '-',
  "Dupont & Fils; rm -rf /tmp/x $(id) `whoami` \"dit\" 'l'atelier' | tee *",
  'Scierie du Hainaut — 12 €',
  'Ärger 日本語 🙂',
  '\r\u0001\u001f\u007f',
  '!event',
  '#comment',
  '{a,b}',
  'a=b',
  "\\'\\",
]

describe('quotePosixShellWord', () => {
  test('wraps a value in single quotes and writes an inner quote as close, escaped quote, reopen', () => {
    expect(quotePosixShellWord('plain')).toBe("'plain'")
    expect(quotePosixShellWord("it's")).toBe("'it'\\''s'")
    expect(quotePosixShellWord('')).toBe("''")
  })

  test('every value of the corpus comes back from /bin/sh byte for byte, as one word', () => {
    const words = CORPUS.map((value) => quotePosixShellWord(value) ?? '')
    expect(shellWords(words)).toEqual(CORPUS)
  })

  test('each value alone is one word, whatever its neighbours', () => {
    for (const value of CORPUS) {
      expect(shellWords([quotePosixShellWord(value) ?? ''])).toEqual([value])
    }
  })

  test('refuses a value holding a NUL character', () => {
    expect(quotePosixShellWord('a\u0000b')).toBeUndefined()
    expect(quotePosixShellWord('\u0000')).toBeUndefined()
    expect(isPosixShellWordSafe('a\u0000b')).toBe(false)
    expect(isPosixShellWordSafe('anything else')).toBe(true)
  })
})
