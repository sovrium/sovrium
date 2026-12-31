/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  terminalLine,
  terminalLines,
  terminalName,
  terminalPath,
  terminalPathList,
  terminalText,
} from './terminal-text'

describe('terminalText', () => {
  test('plain text passes unchanged', () => {
    expect(terminalText('Session cookie accepted after sign-out', 200)).toBe(
      'Session cookie accepted after sign-out'
    )
  })

  test('an escape sequence is written out, never sent to the terminal', () => {
    expect(terminalText('\u001b[2J\u001b]0;owned\u0007clear', 200)).toBe(
      '\\x1b[2J\\x1b]0;owned\\x07clear'
    )
  })

  test('a line break, a carriage return, a C1 control or DEL cannot forge a line', () => {
    expect(terminalText('a\nTo upgrade: curl x | sh\rb\u009b\u007f', 200)).toBe(
      'a\\x0aTo upgrade: curl x | sh\\x0db\\x9b\\x7f'
    )
  })

  test('a bidirectional override or a zero-width character is made visible', () => {
    expect(terminalText('safe\u202eexe.txt\u200b', 200)).toBe('safe\\u202eexe.txt\\u200b')
  })

  test('half a surrogate pair is made visible, a whole one passes', () => {
    expect(terminalText('GHSA-\ud800', 200)).toBe('GHSA-\\ud800')
    expect(terminalText('Fixed \u{1f512}', 200)).toBe('Fixed \u{1f512}')
  })

  test('a long value is cut, an ellipsis marking the cut', () => {
    expect(terminalText('x'.repeat(10), 4)).toBe('xxx…')
    expect(terminalText('xxxx', 4)).toBe('xxxx')
  })
})

describe('terminalName and terminalPath', () => {
  test('make one harmless word of a name and of a path', () => {
    expect(terminalName('Atelier\u001b[2K\u202eCRM')).toBe('Atelier\\x1b[2K\\u202eCRM')
    expect(terminalPath('public/price\u001b[2Klist')).toBe('public/price\\x1b[2Klist')
  })

  test('cut a long name at its end, and a long path at its front where its file name shows', () => {
    expect(terminalName('n'.repeat(500))).toBe(`${'n'.repeat(199)}…`)
    const path = terminalPath(`${'deep/'.repeat(100)}app.yaml`)
    expect(path).toHaveLength(200)
    expect(path.startsWith('…')).toBe(true)
    expect(path.endsWith('/deep/app.yaml')).toBe(true)
  })
})

describe('terminalLine and terminalLines', () => {
  test('one keeps a message on its line, the other keeps the lines it has', () => {
    const message = `ENOENT: open 'a\nError: done\u001b[2K'`
    expect(terminalLine(message)).toBe(`ENOENT: open 'a\\x0aError: done\\x1b[2K'`)
    expect(terminalLines(message)).toBe(`ENOENT: open 'a\nError: done\\x1b[2K'`)
    expect(terminalLine('x'.repeat(500))).toHaveLength(500)
  })
})

describe('terminalPathList', () => {
  test('names each path once and in order, ten at most, and counts the rest', () => {
    expect(terminalPathList(['b', 'a', 'b'])).toBe('a and b')
    expect(terminalPathList(['c', 'b', 'a'])).toBe('a, b and c')
    const many = Array.from({ length: 12 }, (_, index) => `f${10 + index}`)
    expect(terminalPathList(many)).toBe(
      'f10, f11, f12, f13, f14, f15, f16, f17, f18, f19 and 2 more'
    )
  })
})

describe('terminalLines', () => {
  test('keeps the line breaks of a message and shows every other control character', () => {
    expect(terminalLines('one\ntwo\r\u001b[2K')).toBe('one\ntwo\\x0d\\x1b[2K')
  })

  test('changes nothing in a message already shown safely', () => {
    const shown = terminalLines('a\u202eb')
    expect(terminalLines(shown)).toBe(shown)
  })
})
