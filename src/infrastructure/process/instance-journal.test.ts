/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  CRASH_JOURNAL_FALLBACK_SINCE,
  CRASH_JOURNAL_MAX_BYTES,
  crashJournalRead,
  crashJournalReleaseTime,
  crashJournalSince,
  keepNewestJournalLines,
  nothingStartedLine,
  unitSummaryLine,
} from './instance-journal'

describe('crashJournalSince', () => {
  test('passes the recorded release time through exactly as written', () => {
    expect(crashJournalSince('2026-10-08T09:14:03.218Z')).toBe('2026-10-08T09:14:03.218Z')
    expect(crashJournalSince('2026-10-08T09:14:03Z')).toBe('2026-10-08T09:14:03Z')
    expect(crashJournalSince('2026-10-08T09:14:03.123456Z')).toBe('2026-10-08T09:14:03.123456Z')
  })

  test('falls back to the last five minutes when nothing was recorded', () => {
    expect(crashJournalSince(undefined)).toBe('-5min')
    expect(crashJournalSince('')).toBe(CRASH_JOURNAL_FALLBACK_SINCE)
  })

  test('falls back on anything that is not the recorded RFC 3339 UTC shape', () => {
    for (const value of [
      '2026-10-08 09:14:03',
      '2026-10-08T09:14:03',
      '2026-10-08T09:14:03+02:00',
      '2026-10-08T09:14:03.1234567Z',
      'yesterday',
      '-1h',
      '2026-10-08T09:14:03Z --until=now',
      '2026-10-08T09:14:03Z\n',
    ]) {
      expect(crashJournalSince(value)).toBe('-5min')
    }
  })
})

describe('keepNewestJournalLines', () => {
  test('keeps every line when the journal fits', () => {
    expect(keepNewestJournalLines(['a', 'b', 'c'])).toEqual(['a', 'b', 'c'])
    expect(keepNewestJournalLines([])).toEqual([])
  })

  test('drops the oldest lines first, keeping the order', () => {
    // each line counts its bytes plus one newline: 'aaa' = 4
    expect(keepNewestJournalLines(['aaa', 'bbb', 'ccc'], 8)).toEqual(['bbb', 'ccc'])
    expect(keepNewestJournalLines(['aaa', 'bbb', 'ccc'], 7)).toEqual(['ccc'])
  })

  test('counts UTF-8 bytes, not characters', () => {
    // 'é' is two bytes: 'éé' + newline = 5
    expect(keepNewestJournalLines(['éé', 'éé'], 9)).toEqual(['éé'])
    expect(keepNewestJournalLines(['éé', 'éé'], 10)).toEqual(['éé', 'éé'])
  })

  test('stops at the first line that does not fit, never skipping over it', () => {
    expect(keepNewestJournalLines(['a', 'xxxxxxxxxx', 'b'], 6)).toEqual(['b'])
  })

  test('holds the output to 16 KiB by default', () => {
    const line = 'x'.repeat(999)
    const kept = keepNewestJournalLines(Array.from({ length: 50 }, (_, i) => `${line}${i % 10}`))
    const bytes = kept.reduce((sum, l) => sum + l.length + 1, 0)
    expect(bytes).toBeLessThanOrEqual(CRASH_JOURNAL_MAX_BYTES)
    expect(kept).toHaveLength(16)
    expect(kept.at(-1)).toBe(`${line}9`)
  })
})

describe('keepNewestJournalLines with a newest line over the cap', () => {
  test('cuts a newest line longer than 16 KiB alone to the cap and keeps it', () => {
    const huge = 'y'.repeat(CRASH_JOURNAL_MAX_BYTES * 2)
    const kept = keepNewestJournalLines(['older line', huge])
    expect(kept).toHaveLength(1)
    expect(kept[0]).toBe('y'.repeat(CRASH_JOURNAL_MAX_BYTES - 1))
    expect(new TextEncoder().encode(kept[0]).byteLength + 1).toBe(CRASH_JOURNAL_MAX_BYTES)
  })

  test('never cuts inside a character', () => {
    // 'é' is two bytes: a cap of 5 leaves 4 bytes for the line, two whole 'é'
    expect(keepNewestJournalLines(['ééééé'], 5)).toEqual(['éé'])
    // a cap of 6 leaves 5 bytes: the third 'é' would be split, so it is dropped
    expect(keepNewestJournalLines(['ééééé'], 6)).toEqual(['éé'])
  })
})

describe('crashJournalReleaseTime', () => {
  test('anchors on the recorded release time when status.json parses', async () => {
    const time = await Effect.runPromise(
      crashJournalReleaseTime(Effect.succeed({ appliedAt: '2026-10-08T09:14:03.218Z' }))
    )
    expect(time).toBe('2026-10-08T09:14:03.218Z')
  })

  test('anchors on the rollback when one is recorded, not on the restored release', async () => {
    const time = await Effect.runPromise(
      crashJournalReleaseTime(
        Effect.succeed({
          appliedAt: '2026-10-01T08:00:00.000Z',
          rolledBackAt: '2026-10-08T09:14:03.218Z',
        })
      )
    )
    expect(time).toBe('2026-10-08T09:14:03.218Z')
  })

  test('records no time when status.json cannot be parsed, so the window falls back', async () => {
    const unparseable = Effect.try({
      try: () => JSON.parse('{ "revision": "r1", ') as { readonly appliedAt?: string },
      catch: (cause) => ({ _tag: 'StatusUnparseable' as const, cause }),
    })
    const time = await Effect.runPromise(crashJournalReleaseTime(unparseable))
    expect(time).toBeUndefined()
    expect(crashJournalSince(time)).toBe('-5min')
  })

  test('records no time when no release time was recorded', async () => {
    const time = await Effect.runPromise(crashJournalReleaseTime(Effect.succeed({})))
    expect(crashJournalSince(time)).toBe(CRASH_JOURNAL_FALLBACK_SINCE)
  })
})

const RUN = '6f1c2a9e4b7d4e0c9a3b5d8f2e1c4a7b'
const RELEASED = '2026-10-08T09:14:03.218Z'
const releasedSeconds = Math.floor(Date.parse(RELEASED) / 1000)
const failed = { active: 'failed', sub: 'failed', result: 'exit-code', execMainStatus: 1 }

describe('crashJournalRead', () => {
  test('reads the current run by its id when it started after the release', () => {
    expect(
      crashJournalRead(
        { ...failed, invocationId: RUN, startedAtSeconds: releasedSeconds + 2 },
        RELEASED
      )
    ).toEqual({ _tag: 'Invocation', invocationId: RUN })
  })

  test('compares in whole seconds: a run started in the release second is current', () => {
    expect(
      crashJournalRead(
        { ...failed, invocationId: RUN, startedAtSeconds: releasedSeconds },
        RELEASED
      )
    ).toEqual({ _tag: 'Invocation', invocationId: RUN })
  })

  test('reads nothing when the current run started before the release', () => {
    expect(
      crashJournalRead(
        { ...failed, invocationId: RUN, startedAtSeconds: releasedSeconds - 1 },
        RELEASED
      )
    ).toEqual({ _tag: 'NothingSince', releaseTime: RELEASED })
  })

  test('reads the run when its start or the release time is unknown', () => {
    expect(crashJournalRead({ ...failed, invocationId: RUN }, RELEASED)).toEqual({
      _tag: 'Invocation',
      invocationId: RUN,
    })
    expect(
      crashJournalRead({ ...failed, invocationId: RUN, startedAtSeconds: 1 }, undefined)
    ).toEqual({ _tag: 'Invocation', invocationId: RUN })
  })

  test('reads by time since the release when systemd names no run', () => {
    expect(crashJournalRead({ active: 'inactive', sub: 'dead' }, RELEASED)).toEqual({
      _tag: 'Window',
      since: RELEASED,
    })
  })

  test('reads the last five minutes with no run and no release time', () => {
    expect(crashJournalRead({ active: 'inactive', sub: 'dead' }, undefined)).toEqual({
      _tag: 'Window',
      since: '-5min',
    })
  })

  test('reads by time when systemctl show failed', () => {
    expect(crashJournalRead(undefined, RELEASED)).toEqual({ _tag: 'Window', since: RELEASED })
  })

  test('never lets an id that is not 32 hex digits reach the command line', () => {
    for (const invocationId of [`${RUN} -u other`, RUN.toUpperCase(), RUN.slice(1), '']) {
      expect(crashJournalRead({ ...failed, invocationId }, RELEASED)).toEqual({
        _tag: 'Window',
        since: RELEASED,
      })
    }
  })
})

describe('unitSummaryLine and nothingStartedLine', () => {
  test('says what systemd reports about the unit', () => {
    expect(unitSummaryLine('sovrium-app@crm.service', failed)).toBe(
      'sovrium-app@crm.service is failed (sub-state failed, result exit-code, main process exit status 1)'
    )
  })

  test('says unknown for a figure systemd did not report', () => {
    expect(unitSummaryLine('sovrium-app@crm.service', { active: 'unknown', sub: 'unknown' })).toBe(
      'sovrium-app@crm.service is unknown (sub-state unknown, result unknown, main process exit status unknown)'
    )
  })

  test('names the unit and the release time when no process started since', () => {
    expect(nothingStartedLine('sovrium-app@crm.service', RELEASED)).toBe(
      `no process of sovrium-app@crm.service has started since ${RELEASED}`
    )
  })
})
