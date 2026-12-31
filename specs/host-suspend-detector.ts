/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Host-suspend detector for E2E runs.
 *
 * WHY
 * ---
 * When the host sleeps mid-run, every Playwright worker freezes with it and the
 * suite reports the damage as ordinary test failures: "Test timeout of 180000ms
 * exceeded" on a stall group of exactly `workers` tests, plus a cascade of
 * `Server exited before starting (code 1)` once MinIO's 15-minute SigV4 window
 * has been blown. Nothing in that output says the machine was asleep. This
 * probe turns the timeout into the truth.
 *
 * WHAT IT TRIGGERS ON, AND WHY NOT THE OBVIOUS THING
 * --------------------------------------------------
 * The naive detector — "the 1 s interval fired late" — false-positives under
 * the 6-worker load this suite runs at, which is precisely the condition we
 * need it to survive. Comparing the WALL clock against a MONOTONIC clock
 * separates the two: a suspend freezes the monotonic clock while wall time
 * keeps running, whereas event-loop starvation advances both together.
 *
 * That differential is used to LABEL the event, never to gate it. Whether
 * `performance.now()` advances across sleep is a platform/runtime detail we do not
 * control (and cannot verify without actually sleeping the machine), so betting
 * detection on it would risk a detector that silently never fires. Instead:
 *
 *   - FIRE on the wall-clock gap alone. A 15-minute freeze invalidates the run
 *     whether it was a suspend or a stall, so this is the right trigger either
 *     way.
 *   - CLASSIFY with the monotonic gap.
 *   - PRINT BOTH numbers, so a mislabelled event is still diagnosable.
 *
 * Cross-check a reported suspend against the OS with:
 *   pmset -g log | rg '\s(Sleep|DarkWake)\s{2,}'
 */

import { appendFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { printStderr } from '@/infrastructure/logging/cli-output'

/** Default sampling interval. Cheap enough to leave on for every run. */
export const DEFAULT_INTERVAL_MS = 1000

/**
 * Default excess-over-interval that counts as a freeze. Ordinary scheduling jitter
 * under load is milliseconds; a real sleep lasts minutes. 5 s sits far above the noise
 * and far below any real event.
 */
export const DEFAULT_THRESHOLD_MS = 5000

/** Path the probe appends to, relative to the repo root. */
export const SUSPEND_LOG_RELATIVE_PATH = 'test-results/host-suspend.log'

export type SuspendKind = 'suspended' | 'stalled'

export interface SuspendEvent {
  readonly kind: SuspendKind
  /** Excess over the expected interval — the size of the freeze. */
  readonly gapMs: number
  /** Observed wall-clock advance across the tick. */
  readonly wallDeltaMs: number
  /** Observed monotonic-clock advance across the tick. */
  readonly monoDeltaMs: number
  /** Wall-clock instant the freeze is judged to have STARTED. */
  readonly atISO: string
}

export interface ClassifyInput {
  readonly wallDeltaMs: number
  readonly monoDeltaMs: number
  readonly intervalMs: number
  readonly thresholdMs: number
}

/**
 * Decide whether one tick represents a freeze, and of which kind.
 *
 * Returns `null` for a healthy tick. `suspended` when the monotonic clock
 * advanced by less than half the freeze (it was stopped with the machine),
 * `stalled` when both clocks advanced together (the event loop was starved).
 */
export function classifyGap(
  input: ClassifyInput
): { readonly kind: SuspendKind; readonly gapMs: number } | null {
  const gapMs = input.wallDeltaMs - input.intervalMs
  if (gapMs <= input.thresholdMs) return null
  const monoGapMs = input.monoDeltaMs - input.intervalMs
  return { kind: monoGapMs < gapMs / 2 ? 'suspended' : 'stalled', gapMs }
}

const seconds = (ms: number): string => (ms / 1000).toFixed(1)

/** Human-readable `Xh Ym Zs`, for the banner total. */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return h > 0
    ? `${h}h${String(m).padStart(2, '0')}m${String(s).padStart(2, '0')}s`
    : `${m}m${String(s).padStart(2, '0')}s`
}

/** One log line. Written to stderr and appended to the suspend log. */
export function formatEvent(event: SuspendEvent): string {
  const label = event.kind === 'suspended' ? 'HOST SUSPENDED' : 'EVENT LOOP STALLED'
  return (
    `${label} ~${Math.round(event.gapMs / 1000)} s at ${event.atISO} — ` +
    `results after this point are unreliable ` +
    `(wall +${seconds(event.wallDeltaMs)}s, monotonic +${seconds(event.monoDeltaMs)}s)`
  )
}

/**
 * End-of-run banner, or `null` when the run was clean.
 *
 * Deliberately loud: a suspended run's failures are not evidence, and the
 * single most expensive outcome is someone triaging them as real defects.
 */
export function formatBanner(events: readonly SuspendEvent[]): string | null {
  if (events.length === 0) return null
  const totalMs = events.reduce((sum, e) => sum + e.gapMs, 0)
  const suspends = events.filter((e) => e.kind === 'suspended').length
  const stalls = events.length - suspends
  const what = [
    suspends > 0 ? `${suspends} host suspend(s)` : '',
    stalls > 0 ? `${stalls} event-loop stall(s)` : '',
  ]
    .filter(Boolean)
    .join(' + ')
  // A statement, not a frame: T14 leaves a terminal no rule but the blank line, and T35
  // #1 bans exclamation marks. The word `Warning:` carries the severity (T3) and the
  // printer supplies it.
  return [
    `This run was frozen: ${what}, ${formatDuration(totalMs)} total.`,
    `Failures after the first event are not trustworthy. Do not triage them as`,
    `defects until the run is repeated on an awake machine.`,
    `Detail: ${SUSPEND_LOG_RELATIVE_PATH}`,
    `Confirm with pmset -g log | rg '\\s(Sleep|DarkWake)\\s{2,}'`,
  ].join('\n')
}

export interface ProbeOptions {
  /** Wall clock, ms since epoch. */
  readonly now: () => number
  /** Monotonic clock, ms. */
  readonly mono: () => number
  readonly intervalMs?: number
  readonly thresholdMs?: number
  /** Called once per detected freeze. */
  readonly onEvent?: (event: SuspendEvent) => void
}

export interface Probe {
  /** Advance one sampling step. Pure with respect to the injected clocks. */
  readonly tick: () => SuspendEvent | null
  /** Every event detected so far, in order. */
  readonly events: () => readonly SuspendEvent[]
}

/**
 * Timer-free probe core, so the whole detector is testable with injected
 * clocks and no real waiting.
 */
export function createProbe(options: ProbeOptions): Probe {
  const intervalMs = options.intervalMs ?? DEFAULT_INTERVAL_MS
  const thresholdMs = options.thresholdMs ?? DEFAULT_THRESHOLD_MS
  let lastWall = options.now()
  let lastMono = options.mono()
  const events: SuspendEvent[] = []

  const tick = (): SuspendEvent | null => {
    const wall = options.now()
    const monoNow = options.mono()
    const wallDeltaMs = wall - lastWall
    const monoDeltaMs = monoNow - lastMono
    lastWall = wall
    lastMono = monoNow

    const verdict = classifyGap({ wallDeltaMs, monoDeltaMs, intervalMs, thresholdMs })
    if (!verdict) return null

    const event: SuspendEvent = {
      kind: verdict.kind,
      gapMs: verdict.gapMs,
      wallDeltaMs,
      monoDeltaMs,
      // The freeze STARTED at the previous tick, not at the wake-up.
      atISO: new Date(wall - wallDeltaMs).toISOString(),
    }
    events.push(event)
    options.onEvent?.(event)
    return event
  }

  return { tick, events: () => events }
}

/**
 * Append one line to the suspend log, creating it on first use.
 *
 * LAZY BY DESIGN. Playwright clears `outputDir` (`test-results/`) at the start
 * of a run, so a file created during globalSetup would be deleted. Freezes
 * happen mid-run, well after that wipe. The side benefit is a clean signal:
 * the file's ABSENCE means the run was never frozen, rather than being an
 * ambiguous empty file.
 */
export function appendSuspendLog(absolutePath: string, line: string): void {
  try {
    mkdirSync(dirname(absolutePath), { recursive: true })
    appendFileSync(absolutePath, `${line}\n`)
  } catch {
    // The log is a convenience; stderr already carries the event. Never let a
    // disk problem take down a test run.
  }
}

export interface StartedProbe {
  /** Stop sampling and return everything detected. */
  readonly stop: () => readonly SuspendEvent[]
}

export interface StartOptions {
  /** Absolute path of the suspend log; omit to skip file logging. */
  readonly logPath?: string
  readonly intervalMs?: number
  readonly thresholdMs?: number
  /** Defaults to `printStderr`, the sanctioned stderr channel. */
  readonly report?: (line: string) => void
}

/**
 * Start a live probe against the real clocks.
 *
 * The interval is `unref`'d so it can never hold the Playwright orchestrator
 * open at the end of a run.
 */
export function startHostSuspendProbe(options: StartOptions = {}): StartedProbe {
  const report = options.report ?? ((line: string) => printStderr(line))
  const probe = createProbe({
    now: () => Date.now(),
    mono: () => performance.now(),
    intervalMs: options.intervalMs,
    thresholdMs: options.thresholdMs,
    onEvent: (event) => {
      const line = formatEvent(event)
      report(line)
      if (options.logPath) appendSuspendLog(options.logPath, line)
    },
  })

  const timer = setInterval(probe.tick, options.intervalMs ?? DEFAULT_INTERVAL_MS)
  timer.unref?.()

  return {
    stop: () => {
      clearInterval(timer)
      return probe.events()
    },
  }
}
