/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, spyOn, test } from 'bun:test'
import {
  formatClock,
  formatDuration,
  inflect,
  formatJournalEntries,
  formatJournalLine,
  printFailure,
  printJournalError,
  printJournalWarning,
  printProgress,
} from './cli-output'

/**
 * The journal's line grammar, pinned byte for byte
 * (`docs/architecture/patterns/terminal-language.md` T39, T27).
 *
 * The E2E suite asserts the SHAPE — `^\d{2}:\d{2}:\d{2} \[[a-z-]+\] \S` — because
 * a spec cannot pin a wall clock without passing for one second a day. That
 * leaves the exact bytes untested by anything that runs against a real terminal,
 * so they are pinned here against a fixed `Date` instead: this file is the only
 * place a stray space, a lost zero-pad or a UTC slip is visible.
 */

/** A fixed local instant with a two-digit hour, minute and second. */
const AT = new Date(2026, 8, 5, 13, 19, 4)

describe('formatClock', () => {
  test('zero-pads all three fields', () => {
    expect(formatClock(new Date(2026, 0, 2, 3, 4, 5))).toBe('03:04:05')
  })

  test('renders midnight as 00:00:00 and the last second of the day as 23:59:59', () => {
    // Both ends matter. `toLocaleTimeString(…, { hour12: false })` renders
    // midnight as `24:00:00` under several ICU builds, which would satisfy
    // `\d{2}:\d{2}:\d{2}` while reading as an hour that does not exist — the
    // reason this formatter is hand-rolled rather than delegated.
    expect(formatClock(new Date(2026, 5, 1, 0, 0, 0))).toBe('00:00:00')
    expect(formatClock(new Date(2026, 5, 1, 23, 59, 59))).toBe('23:59:59')
  })

  test('reads LOCAL time, not UTC', () => {
    // Compared against the platform's own local rendering rather than against a
    // re-implementation: asserting `getHours()` here would restate the
    // implementation and pass even if it had been written against `getUTCHours`.
    // `en-GB` + `hour12: false` is `HH:MM:SS`, and the fixture deliberately
    // avoids midnight so the `24:00:00` quirk above cannot reach this claim.
    const local = AT.toLocaleTimeString('en-GB', { hour12: false })
    expect(formatClock(AT)).toBe(local)

    // And the guard that makes the above non-vacuous in a UTC-offset machine:
    // a UTC rendering of the same instant is only equal when the offset is zero.
    const utc = AT.toISOString().slice(11, 19)
    expect(AT.getTimezoneOffset() === 0 || formatClock(AT) !== utc).toBe(true)
  })
})

describe('formatJournalLine', () => {
  test('renders "HH:MM:SS [tag] Sentence" with no padding of any kind', () => {
    const line = formatJournalLine({ tag: 'watch', text: 'Server reloaded in 247ms', at: AT })

    expect(line).toBe('13:19:04 [watch] Server reloaded in 247ms')
    expect(line.startsWith(' ')).toBe(false)
    expect(line.endsWith(' ')).toBe(false)
    expect(line).not.toContain('\n')
  })

  test('leaves the sentence verbatim — the caller owns the words', () => {
    expect(
      formatJournalLine({ tag: 'server', text: 'listening on http://localhost:5002', at: AT })
    ).toBe('13:19:04 [server] listening on http://localhost:5002')
  })
})

/**
 * T39's assertable form, widened by T41's optional severity word. Every row a
 * journal printer emits must match it — that is the whole contract multi-line
 * splitting exists to keep, so it is asserted per row rather than eyeballed.
 */
const JOURNAL_ROW = /^\d{2}:\d{2}:\d{2} (?:Warning: |Error: )?\[[a-z][a-z-]*\] \S/

describe('formatJournalEntries', () => {
  test('stamps EVERY row of a multi-line report and drops its blank rows', () => {
    // The exact shape `formatConfigRejection` emits: a headline, a blank, the
    // decode tree, a blank, the guidance. Every row gets the clock and the tag,
    // and no blank lands inside the journal (T39/T40).
    const lines = formatJournalEntries({
      tag: 'watch',
      at: AT,
      severity: 'Error',
      text: [
        'Error: Sovrium refused this configuration — nothing was reloaded.',
        '',
        '{ readonly title: string }',
        '└─ ["title"]',
        '',
        'Run `sovrium validate <config>` to check a config without side effects.',
      ].join('\n'),
    })

    expect(lines).toEqual([
      '13:19:04 Error: [watch] Sovrium refused this configuration — nothing was reloaded.',
      '13:19:04 [watch] { readonly title: string }',
      '13:19:04 [watch] └─ ["title"]',
      '13:19:04 [watch] Run `sovrium validate <config>` to check a config without side effects.',
    ])
    for (const line of lines) expect(line).toMatch(JOURNAL_ROW)
    expect(lines.some((line) => line.includes('\n'))).toBe(false)
  })

  test('writes the severity word on the FIRST row only, and never doubles it', () => {
    const lines = formatJournalEntries({
      tag: 'watch',
      at: AT,
      severity: 'Error',
      text: 'Error: Refused.\nSecond sentence.',
    })

    // Stripped from the text, re-emitted in T41's position — so the word
    // appears exactly once in the entry, before the tag and not after it.
    expect(lines[0]).toBe('13:19:04 Error: [watch] Refused.')
    expect(lines[0]).not.toContain('Error: [watch] Error:')
    expect(lines[1]).toBe('13:19:04 [watch] Second sentence.')
    expect(lines.filter((line) => line.includes('Error: ')).length).toBe(1)
  })

  test('leaves a single-line error as one row', () => {
    expect(
      formatJournalEntries({
        tag: 'watch',
        at: AT,
        severity: 'Error',
        text: 'Reload failed — the previous server is still serving.',
      })
    ).toEqual(['13:19:04 Error: [watch] Reload failed — the previous server is still serving.'])
  })

  test('renders the warning form with the same grammar', () => {
    const lines = formatJournalEntries({
      tag: 'watch',
      at: AT,
      severity: 'Warning',
      text: 'Search index not rebuilt: [IndexError] disk full\n   at build (index.ts:4:2)',
    })

    expect(lines).toEqual([
      '13:19:04 Warning: [watch] Search index not rebuilt: [IndexError] disk full',
      '13:19:04 [watch] at build (index.ts:4:2)',
    ])
    for (const line of lines) expect(line).toMatch(JOURNAL_ROW)
  })

  test('carries a runtime error with its own newlines as stamped continuations', () => {
    // The shipping composition in `start.ts`: one sentence, then whatever
    // `formatRuntimeError` produced — which for a plain `Error` is a `.stack`,
    // opening with its own `Error: ` row and indenting every frame under it.
    const stack = 'Error: boom\n    at reload (start.ts:12:9)\n    at watch (start.ts:40:3)'
    const lines = formatJournalEntries({
      tag: 'watch',
      at: AT,
      severity: 'Error',
      text: `Reload failed — the previous server is still serving.\n${stack}`,
    })

    expect(lines).toEqual([
      '13:19:04 Error: [watch] Reload failed — the previous server is still serving.',
      // The stack's OWN `Error: ` survives: it is the runtime's text on a
      // continuation row, where nothing is doubled — only the first row carries
      // the severity word, and stripping here would delete the error class.
      '13:19:04 [watch] Error: boom',
      '13:19:04 [watch] at reload (start.ts:12:9)',
      '13:19:04 [watch] at watch (start.ts:40:3)',
    ])
    for (const line of lines) expect(line).toMatch(JOURNAL_ROW)
    // One event, one clock: a slow stack must not read as two failures.
    expect(new Set(lines.map((line) => line.slice(0, 8))).size).toBe(1)
  })

  test('renders nothing at all when there is nothing to say', () => {
    // Not a bare stamp, and above all not `''` — `Console.error('')` would emit
    // exactly the blank line T40 forbids.
    expect(formatJournalEntries({ tag: 'watch', at: AT, text: '  \n\n' })).toEqual([])
  })

  test('omits the severity word entirely for the stdout journal', () => {
    expect(
      formatJournalEntries({ tag: 'watch', at: AT, text: 'Server reloaded in 247ms' })
    ).toEqual(['13:19:04 [watch] Server reloaded in 247ms'])
  })
})

describe('formatDuration', () => {
  test('switches from milliseconds to seconds at exactly 1000ms', () => {
    // The boundary is the whole point: `999ms` and `1.0s` differ in unit AND in
    // digits, so an off-by-one here is invisible in prose and obvious on screen.
    expect(formatDuration(999)).toBe('999ms')
    expect(formatDuration(1000)).toBe('1.0s')
    expect(formatDuration(1234)).toBe('1.2s')
  })

  test('switches from seconds to minutes at exactly 60_000ms', () => {
    // Same reasoning as the millisecond boundary above, one band up. The
    // toolchain runs for minutes, and `215.0s` makes the reader divide.
    expect(formatDuration(59_999)).toBe('60.0s')
    expect(formatDuration(60_000)).toBe('1.0m')
    expect(formatDuration(215_000)).toBe('3.6m')
  })

  test('no band rounds into the next one', () => {
    // A band that rendered 59_999 as `1.0m` would print the same string for two
    // durations either side of the edge, which is worse than a clumsy number.
    expect(formatDuration(59_999)).not.toMatch(/m$/)
    expect(formatDuration(999)).not.toMatch(/(?<!m)s$/)
  })

  test('never puts a space before the unit (T27)', () => {
    expect(formatDuration(247)).not.toContain(' ')
    expect(formatDuration(2470)).not.toContain(' ')
    expect(formatDuration(247_000)).not.toContain(' ')
  })
})

describe('inflect', () => {
  test('agrees the noun with the count (T29)', () => {
    expect(inflect(1, 'check')).toBe('1 check')
    expect(inflect(13, 'check')).toBe('13 checks')
  })

  test('zero takes the plural, as English does', () => {
    expect(inflect(0, 'check')).toBe('0 checks')
  })

  test('takes an explicit plural for a noun that does not end in s', () => {
    // `entry` → `entries`. A RULE would be wrong often enough to be worse than
    // nothing, which is why this is a parameter.
    expect(inflect(1, 'entry', 'entries')).toBe('1 entry')
    expect(inflect(52, 'entry', 'entries')).toBe('52 entries')
  })

  test('never emits a parenthetical plural', () => {
    expect(inflect(2, 'file')).not.toContain('(')
  })
})

/**
 * The stderr sink writes RAW BYTES, not `console.error`
 * (`docs/architecture/patterns/terminal-language.md` T35 #3).
 *
 * Bun's `console.error` wraps its argument in `ESC[0m ESC[31m … ESC[0m`
 * whenever stderr is a TTY, so every stderr line it wrote would show red at a
 * terminal — while the structured sink in `telemetry/observability-runtime.ts`,
 * which uses `process.stderr.write`, does not. Reproduce with:
 *
 *     script -q /dev/null bun -e 'console.error("x")' | od -c
 *
 * These tests are the only mechanical guard on that, and they assert BOTH
 * halves. Under a pipe the two calls emit identical bytes (`x\n`), so capturing
 * output proves nothing on its own — the negative assertion, that
 * `console.error` was never reached, is what actually pins the sink.
 */
const captureStderr = (
  emit: () => void
): { readonly writes: readonly string[]; readonly consoleErrorCalls: number } => {
  const write = spyOn(process.stderr, 'write').mockImplementation(() => true)
  const consoleError = spyOn(console, 'error').mockImplementation(() => undefined)
  try {
    emit()
    return {
      writes: write.mock.calls.map((args) => String(args[0])),
      consoleErrorCalls: consoleError.mock.calls.length,
    }
  } finally {
    write.mockRestore()
    consoleError.mockRestore()
  }
}

/** The ANSI introducer Bun's `console.error` prepends on a TTY. */
const ESC = '\u001b'

describe('the stderr sink', () => {
  test('printJournalWarning writes one raw line and never touches console.error', () => {
    const { writes, consoleErrorCalls } = captureStderr(() => {
      printJournalWarning('watch', 'Search index not rebuilt: boom')
    })

    expect(writes.length).toBe(1)
    const written = writes[0] ?? ''
    expect(written.slice(0, 8)).toMatch(/^\d{2}:\d{2}:\d{2}$/)
    // Exact bytes after the wall clock, trailing newline included: the sink
    // supplies the `\n` itself, as `console.error` would.
    expect(written.slice(8)).toBe(' Warning: [watch] Search index not rebuilt: boom\n')
    expect(written).not.toContain(ESC)
    expect(consoleErrorCalls).toBe(0)
  })

  test('printJournalError writes one raw line and never touches console.error', () => {
    const { writes, consoleErrorCalls } = captureStderr(() => {
      printJournalError('watch', 'Reload failed — the previous server is still serving.')
    })

    expect(writes.length).toBe(1)
    const written = writes[0] ?? ''
    expect(written.slice(8)).toBe(
      ' Error: [watch] Reload failed — the previous server is still serving.\n'
    )
    expect(written).not.toContain(ESC)
    expect(consoleErrorCalls).toBe(0)
  })

  test('a multi-line error is ONE write carrying every stamped row', () => {
    const { writes, consoleErrorCalls } = captureStderr(() => {
      printJournalError('watch', 'Refused.\nExpected string, got 42\n\nRun `sovrium validate`.')
    })

    // One write, not three: the rows of a report share a clock and must not be
    // interleavable by a concurrent emitter.
    expect(writes.length).toBe(1)
    const written = writes[0] ?? ''
    const rows = written.split('\n')
    expect(rows[rows.length - 1]).toBe('') // exactly one trailing newline
    expect(rows.slice(0, -1).map((row) => row.slice(8))).toEqual([
      ' Error: [watch] Refused.',
      ' [watch] Expected string, got 42',
      ' [watch] Run `sovrium validate`.',
    ])
    // Every row stamped with the SAME clock, and no ANSI escape anywhere.
    expect(new Set(rows.slice(0, -1).map((row) => row.slice(0, 8))).size).toBe(1)
    expect(written).not.toContain(ESC)
    expect(consoleErrorCalls).toBe(0)
  })

  test('printProgress writes its narration raw', () => {
    const { writes, consoleErrorCalls } = captureStderr(() => {
      printProgress('Compiling CSS', '268 KB')
    })

    // No clock here — narration is not a journal entry — so the bytes are exact.
    expect(writes).toEqual(['Compiling CSS… (268 KB)\n'])
    expect(consoleErrorCalls).toBe(0)
  })

  test('printFailure writes the whole refusal document raw', () => {
    const { writes, consoleErrorCalls } = captureStderr(() => {
      printFailure({
        headline: 'Sovrium refused this configuration — nothing was started.',
        detail: ['Expected string, got 42'],
        guidance: 'Run `sovrium validate <config>`.',
      })
    })

    expect(writes).toEqual([
      'Error: Sovrium refused this configuration — nothing was started.\n' +
        '\n' +
        '  Expected string, got 42\n' +
        '\n' +
        'Run `sovrium validate <config>`.\n',
    ])
    expect(writes[0]).not.toContain(ESC)
    expect(consoleErrorCalls).toBe(0)
  })
})
