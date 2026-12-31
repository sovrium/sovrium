/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { compareVersions, duplicateRows, parseGuideRows, parseGuideSections } from './upgrade-guide'

describe('upgrade-guide', () => {
  const md = [
    'intro',
    '## Upgrading from 1.2 to 1.3',
    '| Removed | Replace with |',
    '| --- | --- |',
    '| `a` | `b` |',
    '',
    '| Other | Column |',
    '| --- | --- |',
    '| `x` | `y` |',
    '## Roll back',
    '| Removed | Replace with |',
    '| --- | --- |',
    '| `not-an-upgrade` | `z` |',
    '## Upgrading from 1.0 to 1.1',
    '| Removed | Replace with |',
    '| --- | --- |',
    '| `old` | `older` |',
    '## Upgrading from 0.9 to 1.0',
    '| Removed | Replace with |',
    '| --- | --- |',
    '| `ancient` | `x` |',
  ].join('\n')

  test('only `Removed…` tables of `## Upgrading from` sections are read', () => {
    expect(parseGuideSections(md).map((s) => [s.from, s.rows.map((r) => r.removed)])).toEqual([
      ['1.2', ['`a`']],
      ['1.0', ['`old`']],
      ['0.9', ['`ancient`']],
    ])
  })

  test('the window opens at the oldest frozen release, across every guide file', () => {
    const removed = (oldestFrozen: string | undefined, docs: readonly string[] = [md]) =>
      parseGuideRows(docs, oldestFrozen).map((r) => r.removed)
    expect(removed('1.0')).toEqual(['`a`', '`old`'])
    expect(removed('1.2')).toEqual(['`a`'])
    expect(removed(undefined)).toEqual(['`a`', '`old`', '`ancient`'])
    // A section moved to the sibling file is still read.
    const [head = '', tail = ''] = md.split('## Upgrading from 1.0')
    expect(removed('1.0', [head, `## Upgrading from 1.0${tail}`])).toEqual(['`a`', '`old`'])
  })

  test('a newest section that removes nothing keeps every older row in the window', () => {
    const shapeOnly = [
      '## Upgrading from 1.3 to 1.4',
      '### A field changes shape',
      '| Before | After |',
      '| --- | --- |',
      '| `"id"` | `{ id }` |',
    ].join('\n')
    const sections = parseGuideSections(`${shapeOnly}\n${md}`)
    expect(sections[0]?.from).toBe('1.3')
    expect(sections[0]?.rows).toEqual([])
    expect(parseGuideRows([`${shapeOnly}\n${md}`], '1.0').map((r) => r.removed)).toEqual([
      '`a`',
      '`old`',
    ])
  })

  test('FAIL-CLOSED: an unreadable heading is admitted, never dropped', () => {
    const odd =
      '## Upgrading from the beta\n| Removed | Replace with |\n| --- | --- |\n| `k` | `v` |'
    expect(parseGuideRows([odd], '9.9').map((r) => r.removed)).toEqual(['`k`'])
  })

  test('a left cell repeated across sections is reported', () => {
    expect(
      duplicateRows([
        { removed: 'k', replaceWith: '' },
        { removed: 'k', replaceWith: '' },
      ])
    ).toEqual(['k'])
  })

  test('compareVersions orders release numbers numerically', () => {
    expect(compareVersions('0.30', '0.4')).toBeGreaterThan(0)
    expect(compareVersions('0.30', '0.30.0')).toBe(0)
    expect(['0.32', '0.30', '0.4'].sort(compareVersions)).toEqual(['0.4', '0.30', '0.32'])
  })
})
