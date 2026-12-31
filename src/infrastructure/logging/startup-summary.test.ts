/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Golden tests for the `sovrium start` / `sovrium build` banner.
 *
 * ## Why these exist
 *
 * The banner is asserted end-to-end by `specs/cli/server-logging/` — twelve
 * `CLI-LOG-OUTPUT-*` spec IDs that boot a real server and regex its stdout.
 * That suite proves the banner is RIGHT; it is far too slow and too indirect to
 * prove that a change to the renderer leaves it UNCHANGED.
 *
 * These goldens hold the exact bytes the renderer emits, on top of the shared
 * `cli-output` vocabulary (see
 * `docs/architecture/patterns/terminal-language.md`), so the byte-identity is
 * provable in milliseconds rather than minutes. Every string below is captured
 * FROM the renderer, not authored against the spec — a golden that encodes what
 * the author wished were true proves nothing.
 *
 * If one of these fails after a renderer change, the change altered published
 * output. That is a spec break, not a test break.
 */

import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { Effect } from 'effect'
import {
  formatDuration,
  renderBuildSummary,
  renderStartupSummary,
  startupSummaryParts,
  type StartupPhase,
} from '@/infrastructure/logging/startup-summary'

/**
 * Run a renderer and return everything it wrote, joined exactly as a terminal
 * would show it.
 *
 * `Console.log` from Effect's default Console service delegates to
 * `globalThis.console.log`, so a spy there captures the real emission path
 * rather than a stand-in.
 */
const capture = (program: Effect.Effect<void>): string => {
  const lines: string[] = []
  const spy = spyOn(console, 'log').mockImplementation((...args: readonly unknown[]) => {
    lines.push(args.map(String).join(' '))
  })
  try {
    Effect.runSync(program)
  } finally {
    spy.mockRestore()
  }
  return lines.join('\n')
}

afterEach(() => {
  // Belt-and-braces: a throwing renderer must not leave console.log patched for
  // the next test file in the same Bun process.
  spyOn(console, 'log').mockRestore()
})

describe('formatDuration', () => {
  // The 1000ms boundary is the whole contract: below it the value is an integer
  // count of milliseconds, at and above it a one-decimal count of seconds.
  test.each([
    [0, '0ms'],
    [1, '1ms'],
    [320, '320ms'],
    [999, '999ms'],
    [1000, '1.0s'],
    [1049, '1.0s'],
    [1050, '1.1s'],
    [1200, '1.2s'],
    // A `sovrium build` long enough to reach the minute band reads `1.0m`
    // rather than making the operator divide. 59_999 stays in seconds — the
    // boundary is exact.
    [59_999, '60.0s'],
    [60_000, '1.0m'],
    [215_000, '3.6m'],
  ])('formats %ims as %s', (ms, expected) => {
    expect(formatDuration(ms)).toBe(expected)
  })
})

/**
 * A stand-in app identity for the goldens whose subject is NOT the identity
 * rows — grouping, blank-line placement, the token footer. Carrying a declared
 * version keeps those fixtures independent of the `1.0.0` default, which has
 * its own test below.
 */
const APP = { name: 'my-app', version: '3.4.5' } as const

describe('renderStartupSummary', () => {
  test('renders the documented shape when warnings and successes are both present', () => {
    const phases: readonly StartupPhase[] = [
      { label: 'No admin user — provision one via `sovrium admin create`', type: 'warning' },
      { label: 'Mode: development', type: 'success' },
      { label: 'Database: SQLite (./.sovrium/database.db)', type: 'success' },
      { label: 'Server ready in 320ms', type: 'success' },
    ]

    expect(
      capture(
        renderStartupSummary({
          app: APP,
          version: '0.2.0',
          phases,
          url: 'http://localhost:3000',
          durationMs: 320,
        })
      )
    ).toBe(
      [
        '',
        '  my-app v3.4.5 (Sovrium v0.2.0)',
        '',
        '  ⚠ No admin user — provision one via `sovrium admin create`',
        '',
        '  ✓ Mode: development',
        '  ✓ Database: SQLite (./.sovrium/database.db)',
        '  ✓ Server ready in 320ms',
        '',
        '  → http://localhost:3000',
        '',
      ].join('\n')
    )
  })

  test('omits the warning block entirely when there are no warnings', () => {
    // The blank line belongs to the BLOCK, not to the separator: a summary with
    // no warnings must not leave a double blank where the block would have been.
    expect(
      capture(
        renderStartupSummary({
          app: APP,
          version: '0.21.0',
          phases: [{ label: 'Mode: production', type: 'success' }],
          url: 'http://localhost:8080',
          durationMs: 12,
        })
      )
    ).toBe(
      [
        '',
        '  my-app v3.4.5 (Sovrium v0.21.0)',
        '',
        '  ✓ Mode: production',
        '',
        '  → http://localhost:8080',
        '',
      ].join('\n')
    )
  })

  test('groups all warnings above all successes regardless of input order', () => {
    // `warning-display-and-security-gating.spec.ts` asserts this invariant
    // end-to-end. Encoding it here means a renderer refactor cannot break it
    // silently and blame a slow E2E run.
    const interleaved: readonly StartupPhase[] = [
      { label: 'Mode: development', type: 'success' },
      { label: 'First warning', type: 'warning' },
      { label: 'CSS compiled (90 KB)', type: 'success' },
      { label: 'Second warning', type: 'warning' },
    ]

    const output = capture(
      renderStartupSummary({
        app: APP,
        version: '0.21.0',
        phases: interleaved,
        url: 'http://localhost:3000',
        durationMs: 5,
      })
    )

    const lines = output.split('\n')
    const lastWarning = lines.findLastIndex((line) => line.includes('⚠'))
    const firstSuccess = lines.findIndex((line) => line.includes('✓'))
    expect(lastWarning).toBeGreaterThanOrEqual(0)
    expect(lastWarning).toBeLessThan(firstSuccess)
  })

  test('drops `skip` phases — only warnings and successes are rendered', () => {
    const output = capture(
      renderStartupSummary({
        app: APP,
        version: '0.21.0',
        phases: [
          { label: 'Skipped entirely', type: 'skip' },
          { label: 'Mode: development', type: 'success' },
        ],
        url: 'http://localhost:3000',
        durationMs: 5,
      })
    )

    expect(output).not.toContain('Skipped entirely')
  })

  test('appends the one-time bootstrap-token footer at a deeper indent', () => {
    // The plaintext gets its own row at 4 spaces so a 64-hex token clears 80
    // columns. `specs/fixtures/schema-management.ts` greps for the phrase plus
    // the hex across whitespace, so both the wording and the split matter.
    const plaintext = 'a'.repeat(64)

    expect(
      capture(
        renderStartupSummary({
          app: APP,
          version: '0.21.0',
          phases: [{ label: 'Mode: development', type: 'success' }],
          url: 'http://localhost:3000',
          durationMs: 5,
          bootstrapToken: {
            plaintext,
            claimEndpoint: '/api/admin/bootstrap/claim',
            expiresInMinutes: 60,
          },
        })
      )
    ).toBe(
      [
        '',
        '  my-app v3.4.5 (Sovrium v0.21.0)',
        '',
        '  ✓ Mode: development',
        '',
        '  → http://localhost:3000',
        '  → First-admin token (POST /api/admin/bootstrap/claim):',
        `    ${plaintext}`,
        '',
      ].join('\n')
    )
  })

  test('stands `v1.0.0` in for an app that declares no version', () => {
    // The substitution lives at the render site, NOT on `VersionSchema`: three
    // other consumers read the absence and would change meaning if the schema
    // filled it in. This test is the only place that pins the value.
    const output = capture(
      renderStartupSummary({
        app: { name: 'x' },
        version: '0.2.0',
        phases: [{ label: 'Mode: development', type: 'success' }],
        url: 'http://localhost:3000',
        durationMs: 5,
      })
    )

    expect(output.split('\n')[1]).toBe('  x v1.0.0 (Sovrium v0.2.0)')
  })

  test('gives a declared description its own row, and emits no row for an empty one', () => {
    // Asserted as WHOLE documents rather than by row, because the failure this
    // guards against is a blank row: an empty description gated on
    // `!== undefined` would sit immediately above the block's own closing
    // blank, and a per-row assertion cannot see the double blank that makes.
    const phases: readonly StartupPhase[] = [{ label: 'Mode: development', type: 'success' }]
    const base = {
      app: APP,
      version: '0.2.0',
      phases,
      url: 'http://localhost:3000',
      durationMs: 5,
    } as const

    expect(
      capture(
        renderStartupSummary({
          ...base,
          app: { ...APP, description: 'A CRM workspace — contacts, deals, and tasks.' },
        })
      )
    ).toBe(
      [
        '',
        '  my-app v3.4.5 (Sovrium v0.2.0)',
        '  A CRM workspace — contacts, deals, and tasks.',
        '',
        '  ✓ Mode: development',
        '',
        '  → http://localhost:3000',
        '',
      ].join('\n')
    )

    // `''` is a VALID `DescriptionSchema` value, so this is a real input and
    // not a defensive branch. It must render exactly as no description at all.
    expect(capture(renderStartupSummary({ ...base, app: { ...APP, description: '' } }))).toBe(
      [
        '',
        '  my-app v3.4.5 (Sovrium v0.2.0)',
        '',
        '  ✓ Mode: development',
        '',
        '  → http://localhost:3000',
        '',
      ].join('\n')
    )
  })
})

describe('renderBuildSummary', () => {
  test('is byte-identical to the startup banner with the output dir as footer', () => {
    // This is the whole reason the renderer was centralised. If the two ever
    // diverge, the docstring in startup-summary.ts is lying.
    const phases: readonly StartupPhase[] = [
      { label: 'Mode: production', type: 'success' },
      { label: 'Generated 12 files in 1.4s', type: 'success' },
    ]

    // The SAME `app` on both sides, so the comparison still proves byte
    // identity of the renderer rather than passing on two different headers.
    const build = capture(
      renderBuildSummary({ app: APP, version: '0.21.0', phases, outputDir: './dist' })
    )
    const start = capture(
      renderStartupSummary({ app: APP, version: '0.21.0', phases, url: './dist', durationMs: 1400 })
    )

    expect(build).toBe(start)
    expect(build).toBe(
      [
        '',
        '  my-app v3.4.5 (Sovrium v0.21.0)',
        '',
        '  ✓ Mode: production',
        '  ✓ Generated 12 files in 1.4s',
        '',
        '  → ./dist',
        '',
      ].join('\n')
    )
  })
})

describe('startupSummaryParts', () => {
  test('splits the banner into its header, ⚠ rows, ✓ rows and token row, with no footer', () => {
    const parts = startupSummaryParts({
      app: { name: 'crm', description: 'Contacts and deals.' },
      version: '0.47.1',
      phases: [
        { label: 'Database: SQLite', type: 'success' },
        { label: 'Email: not configured', type: 'warning' },
        { label: 'Storage: skipped', type: 'skip' },
      ],
      bootstrapToken: { plaintext: 'f'.repeat(64), claimEndpoint: '/claim', expiresInMinutes: 60 },
    })
    expect(parts.header).toEqual([
      { text: 'crm v1.0.0 (Sovrium v0.47.1)' },
      { text: 'Contacts and deals.' },
    ])
    expect(parts.warnings).toEqual([{ glyph: 'warn', text: 'Email: not configured' }])
    expect(parts.successes).toEqual([{ glyph: 'ok', text: 'Database: SQLite' }])
    expect(parts.token).toEqual([
      { glyph: 'at', text: 'First-admin token (POST /claim):', detail: ['f'.repeat(64)] },
    ])
  })

  test('has no token row when no token was minted', () => {
    const parts = startupSummaryParts({ app: { name: 'x' }, version: '1.0.0', phases: [] })
    expect(parts.token).toEqual([])
  })
})
