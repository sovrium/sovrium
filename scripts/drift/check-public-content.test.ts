/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import {
  compareToBaseline,
  countsOf,
  explainRule,
  newRules,
  parseTracked,
  readExtraPatterns,
  risenRules,
  totalOf,
  unknownArguments,
} from './check-public-content'

describe('parseTracked', () => {
  test('reads mode and path, spaces included, and lists a conflicted path once', () => {
    const stdout = [
      '100644 aaaa 0\tdocs/a b.md',
      '120000 bbbb 0\tlink',
      '100644 cccc 2\tsrc/x.ts',
      '100644 dddd 3\tsrc/x.ts',
      '',
    ].join('\0')
    expect(parseTracked(stdout)).toEqual([
      { path: 'docs/a b.md', symlink: false },
      { path: 'link', symlink: true },
      { path: 'src/x.ts', symlink: false },
    ])
  })
})

describe('the ratchet', () => {
  const frozen = { 'home-path': { 'a.md': 2, 'b.md': 1 } }

  test('is silent on an equal tree', () => {
    expect(compareToBaseline(frozen, frozen)).toEqual([])
  })

  test('reports a rise, a fall, a new file and a new rule', () => {
    const now = { 'home-path': { 'a.md': 3 }, 'incident-id': { 'c.md': 1 } }
    expect(compareToBaseline(now, frozen)).toEqual([
      { rule: 'home-path', path: 'a.md', frozen: 2, now: 3 },
      { rule: 'home-path', path: 'b.md', frozen: 1, now: 0 },
      { rule: 'incident-id', path: 'c.md', frozen: 0, now: 1 },
    ])
  })

  test('may be lowered after a file moved, not after content was added', () => {
    expect(risenRules({ 'home-path': { 'moved.md': 2, 'b.md': 1 } }, frozen)).toEqual([])
    expect(risenRules({ 'home-path': { 'a.md': 4 } }, frozen)).toEqual(['home-path'])
    expect(risenRules({ 'incident-id': { 'c.md': 1 } }, frozen)).toEqual(['incident-id'])
  })

  test('freezes the first count of a new rule only, never of a rule that drained', () => {
    const held = new Set(['incident-id'])
    expect(newRules(['home-path', 'incident-id', 'private-link'], frozen, held)).toEqual([
      'private-link',
    ])
  })
})

describe('explainRule', () => {
  const census = new Map([
    [
      'home-path' as const,
      new Map([
        ['docs/z.md', [4, 4, 9]],
        ['CLAUDE.md', [0]],
      ]),
    ],
  ])

  test('counts, then lists every file with its lines', () => {
    expect(totalOf(countsOf(census), 'home-path')).toBe(4)
    const report = explainRule('home-path', census)
    expect(report).toContain('home-path: 4 finding(s) in 2 file(s)')
    expect(report).toContain('docs/z.md (line 4, 9)')
    expect(report).toEndWith('CLAUDE.md\ndocs/z.md (line 4, 9)')
  })

  test('says zero for a rule with no finding', () => {
    expect(explainRule('incident-id', census)).toStartWith('incident-id: 0 finding(s) in 0 file(s)')
  })
})

describe('unknownArguments', () => {
  test('refuses a mistyped flag, and takes the rule named after --explain', () => {
    expect(unknownArguments(['--publishible'])).toEqual(['--publishible'])
    expect(unknownArguments(['--explain', 'home-path'])).toEqual([])
    expect(unknownArguments(['--publishable', '--update-baseline'])).toEqual([])
  })
})

describe('readExtraPatterns', () => {
  let dir = ''
  const list = (content: string): string => {
    const file = join(dir, 'patterns.txt')
    writeFileSync(file, content)
    return file
  }
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'sovrium-public-content-'))
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  test('is absent by default', () => {
    expect(readExtraPatterns(undefined)).toEqual([])
    expect(readExtraPatterns('')).toEqual([])
  })

  test('reads one pattern per line, whatever the case, comments aside', () => {
    const patterns = readExtraPatterns(list('# a comment\nblue heron\n\nred.kite\n'))
    expect(patterns).toHaveLength(2)
    expect(patterns[0]?.test('The Blue Heron')).toBe(true)
  })

  test('throws on a missing or empty list, and never quotes an invalid line', () => {
    expect(() => readExtraPatterns(join(dir, 'absent.txt'))).toThrow()
    expect(() => readExtraPatterns(list('# nothing\n'))).toThrow('no pattern')
    let message = ''
    try {
      readExtraPatterns(list('ok\nblue(heron'))
    } catch (error) {
      message = String(error)
    }
    expect(message).toContain('pattern #2')
    expect(message).not.toContain('heron')
  })
})
