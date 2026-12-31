/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  DEFAULT_INTERVAL_MS,
  DEFAULT_THRESHOLD_MS,
  appendSuspendLog,
  classifyGap,
  createProbe,
  formatBanner,
  formatDuration,
  formatEvent,
  type SuspendEvent,
} from './host-suspend-detector'

const INTERVAL = DEFAULT_INTERVAL_MS
const THRESHOLD = DEFAULT_THRESHOLD_MS

const classify = (wallDeltaMs: number, monoDeltaMs: number) =>
  classifyGap({ wallDeltaMs, monoDeltaMs, intervalMs: INTERVAL, thresholdMs: THRESHOLD })

describe('classifyGap — healthy ticks never fire', () => {
  test('an exact tick is silent', () => {
    expect(classify(1000, 1000)).toBeNull()
  })

  test('ordinary scheduling jitter under load is silent', () => {
    expect(classify(1200, 1200)).toBeNull()
  })

  test('a 4.9 s excess is below threshold — the 6-worker load must not trip this', () => {
    expect(classify(5900, 5900)).toBeNull()
  })

  test('exactly at the threshold does not fire (strict >)', () => {
    expect(classify(1000 + THRESHOLD, 1000 + THRESHOLD)).toBeNull()
  })

  test('one millisecond past the threshold does fire', () => {
    expect(classify(1001 + THRESHOLD, 1001 + THRESHOLD)).not.toBeNull()
  })
})

describe('classifyGap — suspend vs stall', () => {
  test('wall runs, monotonic frozen -> suspended (an idle sleep of 983 s)', () => {
    const verdict = classify(984_000, 1050)
    expect(verdict?.kind).toBe('suspended')
    expect(verdict?.gapMs).toBe(983_000)
  })

  test('both clocks advance together -> stalled, not suspended', () => {
    expect(classify(984_000, 983_500)?.kind).toBe('stalled')
  })

  test('a 3m29s freeze still fires — the short sleep that produced ZERO SigV4 skew', () => {
    // The control case: shorter than MinIO's 15-minute window, so it left no
    // S3 fingerprint at all. Only this probe would have seen it.
    const verdict = classify(210_000, 1000)
    expect(verdict?.kind).toBe('suspended')
    expect(Math.round((verdict?.gapMs ?? 0) / 1000)).toBe(209)
  })

  test('monotonic at exactly half the gap classifies as stalled (boundary)', () => {
    // gap = 100_000; monoGap = 50_000 is NOT < gap/2, so it is a stall.
    expect(classify(101_000, 51_000)?.kind).toBe('stalled')
  })

  test('monotonic just under half the gap classifies as suspended', () => {
    expect(classify(101_000, 50_999)?.kind).toBe('suspended')
  })

  test('detection does NOT depend on the monotonic clock — a runtime whose monotonic clock keeps running still fires', () => {
    // The whole point of triggering on wall time: if performance.now() turns
    // out to advance across sleep, we mislabel the event but never miss it.
    expect(classify(984_000, 984_000)).not.toBeNull()
  })
})

/** Drive a probe over a scripted pair of clock readings — no real waiting. */
const probeOver = (wall: readonly number[], mono: readonly number[]) => {
  let i = 0
  let j = 0
  const seen: SuspendEvent[] = []
  const probe = createProbe({
    now: () => wall[i++] ?? 0,
    mono: () => mono[j++] ?? 0,
    onEvent: (e) => seen.push(e),
  })
  return { probe, seen }
}

describe('createProbe — injected clocks, no real waiting', () => {
  test('a run of healthy ticks produces no events', () => {
    const { probe, seen } = probeOver([0, 1000, 2000, 3000], [0, 1000, 2000, 3000])
    probe.tick()
    probe.tick()
    probe.tick()
    expect(seen).toEqual([])
    expect(probe.events()).toEqual([])
  })

  test('one suspend is detected, timestamped at the START of the freeze', () => {
    const t0 = Date.parse('2026-01-15T21:20:30.000Z')
    const { probe, seen } = probeOver([t0, t0 + 1000, t0 + 1000 + 984_000], [0, 1000, 2050])
    probe.tick() // healthy
    probe.tick() // the freeze
    expect(seen).toHaveLength(1)
    expect(seen[0]?.kind).toBe('suspended')
    // The freeze began when the previous tick ran, not when we woke up.
    expect(seen[0]?.atISO).toBe(new Date(t0 + 1000).toISOString())
  })

  test('multiple freezes accumulate in order', () => {
    const t0 = 1_000_000
    const { probe, seen } = probeOver(
      [t0, t0 + 984_000, t0 + 984_000 + 1000, t0 + 984_000 + 1000 + 210_000],
      [0, 1050, 2050, 3050]
    )
    probe.tick()
    probe.tick()
    probe.tick()
    expect(seen).toHaveLength(2)
    expect(probe.events()).toHaveLength(2)
    expect(seen.map((e) => Math.round(e.gapMs / 1000))).toEqual([983, 209])
  })

  test('the clock baseline advances, so one freeze is not reported twice', () => {
    const t0 = 0
    const { probe, seen } = probeOver(
      [t0, t0 + 984_000, t0 + 985_000, t0 + 986_000],
      [0, 1050, 2050, 3050]
    )
    probe.tick()
    probe.tick()
    probe.tick()
    expect(seen).toHaveLength(1)
  })
})

/** A 983 s sleep as a SuspendEvent, overridable per assertion. */
const event = (over: Partial<SuspendEvent> = {}): SuspendEvent => ({
  kind: 'suspended',
  gapMs: 983_000,
  wallDeltaMs: 984_000,
  monoDeltaMs: 1050,
  atISO: '2026-01-15T21:20:30.000Z',
  ...over,
})

describe('formatEvent', () => {
  test('a suspend line carries the exact contract wording', () => {
    expect(formatEvent(event())).toBe(
      'HOST SUSPENDED ~983 s at 2026-01-15T21:20:30.000Z — results after this point are unreliable (wall +984.0s, monotonic +1.1s)'
    )
  })

  test('a stall is labelled differently so it is not blamed on the OS', () => {
    expect(formatEvent(event({ kind: 'stalled', monoDeltaMs: 983_500 }))).toStartWith(
      'EVENT LOOP STALLED ~983 s at'
    )
  })

  test('both raw deltas are printed, so a mislabelled event stays diagnosable', () => {
    const line = formatEvent(event())
    expect(line).toContain('wall +984.0s')
    expect(line).toContain('monotonic +1.1s')
  })
})

describe('formatDuration', () => {
  test('sub-hour renders as minutes and seconds', () => {
    expect(formatDuration(209_000)).toBe('3m29s')
  })

  test('the incident total renders with an hour component', () => {
    // 16m23s + 15m28s + 15m08s + 3m29s + 15m46s = 66m14s
    expect(formatDuration(66 * 60_000 + 14_000)).toBe('1h06m14s')
  })

  test('zero is not negative', () => {
    expect(formatDuration(0)).toBe('0m00s')
  })
})

/** A minimal event of a given kind and size, for banner arithmetic. */
const ev = (kind: 'suspended' | 'stalled', gapMs: number): SuspendEvent => ({
  kind,
  gapMs,
  wallDeltaMs: gapMs + 1000,
  monoDeltaMs: 1000,
  atISO: '2026-01-15T21:20:30.000Z',
})

describe('formatBanner', () => {
  test('a clean run prints nothing at all', () => {
    expect(formatBanner([])).toBeNull()
  })

  test('a single suspend is announced with its duration', () => {
    const banner = formatBanner([ev('suspended', 983_000)])
    expect(banner).toContain('1 host suspend(s)')
    expect(banner).toContain('16m23s')
  })

  test('the full incident: five freezes totalling ~66 min', () => {
    const banner = formatBanner([
      ev('suspended', 983_000),
      ev('suspended', 928_000),
      ev('suspended', 908_000),
      ev('suspended', 209_000),
      ev('suspended', 946_000),
    ])
    expect(banner).toContain('5 host suspend(s)')
    expect(banner).toContain('1h0')
  })

  test('suspends and stalls are counted separately', () => {
    const banner = formatBanner([ev('suspended', 983_000), ev('stalled', 20_000)])
    expect(banner).toContain('1 host suspend(s)')
    expect(banner).toContain('1 event-loop stall(s)')
  })

  test('the banner tells the reader not to triage the failures', () => {
    // `NOT trustworthy` in ALL CAPS would perform urgency instead of stating a fact
    // (T35 #9).
    const banner = formatBanner([ev('suspended', 983_000)])
    expect(banner).toContain('not trustworthy')
    expect(banner).toContain('pmset -g log')
  })

  test('the banner draws no rule and shouts no exclamation', () => {
    // T14 leaves a terminal no rule but the blank line; T35 #1 bans the exclamation
    // mark anywhere.
    const banner = formatBanner([ev('suspended', 983_000)]) ?? ''
    expect(banner).not.toContain('=')
    expect(banner).not.toContain('!')
  })
})

describe('appendSuspendLog', () => {
  test('creates the file and its directory on first use, then appends', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sovrium-suspend-'))
    const path = join(dir, 'nested', 'host-suspend.log')
    try {
      appendSuspendLog(path, 'first')
      appendSuspendLog(path, 'second')
      expect(readFileSync(path, 'utf8')).toBe('first\nsecond\n')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('an unwritable path never throws — the log must not take down a test run', () => {
    expect(() => appendSuspendLog('/proc/definitely/not/writable.log', 'x')).not.toThrow()
  })
})
