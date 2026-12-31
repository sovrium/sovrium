/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  APPEND_ONLY_LOGS,
  appendOnlyLogOf,
  parseLog,
  unionAppendOnlyLog,
} from './integrate-lanes-logs'

const LOG = appendOnlyLogOf('docs/user-stories/decisions.md')!
const PREAMBLE =
  '# Product Feature Decision Log\n\nAdd new entries at the top (newest first).\n\n---\n\n'
const entry = (id: number, body = `Body of ${id}.`, separator = '\n'): string =>
  `## DEC-${id}: Title ${id} (2026-12-08)\n\n${body}\n${separator}`
const log = (...entries: string[]): string => PREAMBLE + entries.join('')

const BASE = log(entry(1771), entry(1770, 'Body of 1770.', '\n---\n\n'), entry(1769))

const union = (ours: string, theirs: string, base = BASE) =>
  unionAppendOnlyLog(base, ours, theirs, LOG)

describe('the declared logs', () => {
  test('decisions.md is declared; FEATURES.md and the changelogs are not', () => {
    expect(APPEND_ONLY_LOGS.map((l) => l.file)).toEqual(['docs/user-stories/decisions.md'])
    expect(appendOnlyLogOf('docs/user-stories/FEATURES.md')).toBeUndefined()
    expect(appendOnlyLogOf('CHANGELOG.md')).toBeUndefined()
  })

  test('the real file parses into a preamble and entries with unique ids', async () => {
    const text = await Bun.file(
      new URL('../../docs/user-stories/decisions.md', import.meta.url)
    ).text()
    const parsed = parseLog(text, LOG.heading)
    expect(parsed.preamble).toContain('newest first')
    expect(parsed.entries.length).toBeGreaterThan(100)
    expect(new Set(parsed.entries.map((e) => e.id)).size).toBe(parsed.entries.length)
    expect(parsed.preamble + parsed.entries.map((e) => e.text).join('')).toBe(text)
  })
})

describe('unionAppendOnlyLog resolves', () => {
  test('two lanes each adding one entry at the top: both, newest first, nothing else moved', () => {
    const ours = log(
      entry(1772),
      entry(1771),
      entry(1770, 'Body of 1770.', '\n---\n\n'),
      entry(1769)
    )
    const theirs = log(
      entry(1773),
      entry(1771),
      entry(1770, 'Body of 1770.', '\n---\n\n'),
      entry(1769)
    )
    expect(union(ours, theirs)).toEqual({
      kind: 'resolved',
      added: [1773, 1772],
      text: log(
        entry(1773),
        entry(1772),
        entry(1771),
        entry(1770, 'Body of 1770.', '\n---\n\n'),
        entry(1769)
      ),
    })
  })

  test('one side amending an old entry while both add: the amendment is kept', () => {
    const amended = entry(1769, 'Body of 1769.\n\n**Amendment A1.** More.')
    const ours = log(entry(1772), entry(1771), entry(1770, 'Body of 1770.', '\n---\n\n'), amended)
    const theirs = log(
      entry(1773),
      entry(1771),
      entry(1770, 'Body of 1770.', '\n---\n\n'),
      entry(1769)
    )
    const outcome = union(ours, theirs)
    expect(outcome.kind).toBe('resolved')
    if (outcome.kind === 'resolved') expect(outcome.text).toContain('**Amendment A1.** More.')
  })

  test('the same entry reaching both sides (one commit in both branches) is kept once', () => {
    const ours = log(
      entry(1772),
      entry(1771),
      entry(1770, 'Body of 1770.', '\n---\n\n'),
      entry(1769)
    )
    const theirs = log(
      entry(1773),
      entry(1772),
      entry(1771),
      entry(1770, 'Body of 1770.', '\n---\n\n'),
      entry(1769)
    )
    expect(union(ours, theirs)).toMatchObject({ kind: 'resolved', added: [1773, 1772] })
  })

  test('an entry with no blank line before the next heading gets one', () => {
    const ours = log(
      `## DEC-1772: T (2026-12-08)\n\nBody.\n`,
      entry(1771),
      entry(1770, 'Body of 1770.', '\n---\n\n'),
      entry(1769)
    )
    const theirs = log(
      entry(1773),
      entry(1771),
      entry(1770, 'Body of 1770.', '\n---\n\n'),
      entry(1769)
    )
    const outcome = union(ours, theirs)
    expect(outcome.kind).toBe('resolved')
    if (outcome.kind === 'resolved') expect(outcome.text).toContain('Body.\n\n## DEC-1771')
  })
})

describe('unionAppendOnlyLog refuses', () => {
  const rest = [entry(1771), entry(1770, 'Body of 1770.', '\n---\n\n'), entry(1769)]

  test('two lanes that both took the same id with different text', () => {
    const outcome = union(log(entry(1772, 'Mine.'), ...rest), log(entry(1772, 'Theirs.'), ...rest))
    expect(outcome).toMatchObject({ kind: 'refused' })
    if (outcome.kind === 'refused') expect(outcome.reason).toContain('different entry 1772')
  })

  test('an existing entry edited differently on both sides', () => {
    const outcome = union(
      log(entry(1772), entry(1771, 'Mine.'), ...rest.slice(1)),
      log(entry(1773), entry(1771, 'Theirs.'), ...rest.slice(1))
    )
    expect(outcome).toMatchObject({
      kind: 'refused',
      reason: 'entry 1771 was edited differently on both sides',
    })
  })

  test('an existing entry removed or moved', () => {
    expect(
      union(log(entry(1772), entry(1771), entry(1769)), log(entry(1773), ...rest))
    ).toMatchObject({
      kind: 'refused',
      reason: 'an existing entry was removed or moved',
    })
    expect(
      union(
        log(entry(1772), entry(1770, 'Body of 1770.', '\n---\n\n'), entry(1771), entry(1769)),
        log(entry(1773), ...rest)
      )
    ).toMatchObject({ kind: 'refused', reason: 'an existing entry was removed or moved' })
  })

  test('a new entry below an existing one, or an id not above the base', () => {
    expect(
      union(log(entry(1771), entry(1772), ...rest.slice(1)), log(entry(1773), ...rest))
    ).toMatchObject({
      kind: 'refused',
      reason: 'ours adds an entry below an existing one',
    })
    expect(union(log(entry(1772), ...rest), log(entry(1700), ...rest))).toMatchObject({
      kind: 'refused',
      reason: "theirs's new id 1700 is not above the base's highest",
    })
  })

  test('a changed preamble, a duplicate id, or a heading with no body', () => {
    expect(
      union(`# Edited\n\n${log(entry(1772), ...rest)}`, log(entry(1773), ...rest))
    ).toMatchObject({
      kind: 'refused',
      reason: 'the text above the first entry changed',
    })
    expect(union(log(entry(1772), entry(1772), ...rest), log(entry(1773), ...rest))).toMatchObject({
      kind: 'refused',
      reason: 'ours holds id 1772 twice',
    })
    expect(
      union(log('## DEC-1772: Empty (2026-12-08)\n\n', ...rest), log(entry(1773), ...rest))
    ).toMatchObject({
      kind: 'refused',
      reason: "ours's entry 1772 has no body",
    })
  })
})
