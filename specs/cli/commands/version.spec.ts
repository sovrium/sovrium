/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@playwright/test'
import { captureCliCommand } from '@/specs/fixtures/cli'

/**
 * E2E Tests for `sovrium --version` Command Surface (Invocation Contract)
 *
 * Source: docs/user-stories/as-developer/cli/commands/version.md
 *
 * These tests cover the *invocation contract* gaps not exercised by the
 * canonical CLI-VERSION-001..004 specs in specs/cli/help-command.spec.ts:
 * stream choice (stdout vs stderr), interaction with unrelated flags, and the
 * "no network request" guarantee. Output-content coverage (semver format,
 * package.json alignment, alias parity) lives in help-command.spec.ts under
 * US-CLI-HELP-COMMAND.
 */

test.describe('US-CLI-COMMANDS-VERSION: `sovrium --version` Command Surface', () => {
  // ─── @spec tests ──────────────────────────────────────────────────────────

  test(
    'CLI-COMMANDS-VERSION-001: `--version` writes to stdout (not stderr) for shell composition',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The CLI is available
      // WHEN: `sovrium --version` is invoked
      const { stdout, stderr, exitCode } = await captureCliCommand('--version')

      // THEN: Exit 0, version string is on stdout, stderr is empty
      // (shell composition like `VER=$(sovrium --version)` must work without
      // pulling diagnostic noise into the captured variable).
      expect(exitCode).toBe(0)
      expect(stdout.trim()).toMatch(/^\d+\.\d+\.\d+/)
      expect(stderr.trim()).toBe('')
    }
  )

  test(
    'CLI-COMMANDS-VERSION-002: all three aliases produce byte-identical stdout',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The CLI is available
      // WHEN: All three version aliases are invoked
      const longFlag = await captureCliCommand('--version')
      const shortFlag = await captureCliCommand('-v')
      const subcommand = await captureCliCommand('version')

      // THEN: All three exit 0 and emit the exact same stdout (byte-equal)
      expect(longFlag.exitCode).toBe(0)
      expect(shortFlag.exitCode).toBe(0)
      expect(subcommand.exitCode).toBe(0)
      expect(longFlag.stdout).toBe(shortFlag.stdout)
      expect(longFlag.stdout).toBe(subcommand.stdout)
    }
  )

  test(
    'CLI-COMMANDS-VERSION-003: `--version` exits 0 even alongside unrelated flags',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The CLI is available
      // WHEN: `sovrium --version --watch --output=x` is invoked
      const { stdout, exitCode } = await captureCliCommand('--version', ['--watch', '--output=x'])

      // THEN: Exits 0 and still prints the version (unrelated flags ignored
      // for version queries).
      expect(exitCode).toBe(0)
      expect(stdout.trim()).toMatch(/^\d+\.\d+\.\d+/)
    }
  )

  test(
    'CLI-COMMANDS-VERSION-004: `--version` does not perform any network request',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The CLI is available; the update-check API host is overridden
      // to an unroutable address (TEST-NET-1 per RFC 5737). If `--version`
      // ever calls into the update probe, the command will hang or fail; if
      // it correctly skips the network entirely, the command exits fast.
      const start = Date.now()

      // WHEN: `sovrium --version` is invoked with the API host blackholed
      const { stdout, exitCode } = await captureCliCommand('--version', [], {
        env: {
          SOVRIUM_UPDATE_API_HOST: '192.0.2.1',
          NODE_OPTIONS: '--dns-result-order=ipv4first',
        },
        timeout: 5000,
      })
      const elapsedMs = Date.now() - start

      // THEN: Exits 0, prints the version, and completes well under any
      // sensible network timeout (proving no network call was attempted).
      expect(exitCode).toBe(0)
      expect(stdout.trim()).toMatch(/^\d+\.\d+\.\d+/)
      expect(elapsedMs).toBeLessThan(3000)
    }
  )

  // ─── @regression test (consolidates all @spec behaviors) ──────────────────

  test(
    'CLI-COMMANDS-VERSION-REGRESSION: full `sovrium --version` invocation-contract workflow',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      test.setTimeout(60_000)

      await test.step('CLI-COMMANDS-VERSION-001: --version writes to stdout', async () => {
        const { stdout, stderr, exitCode } = await captureCliCommand('--version')
        expect(exitCode).toBe(0)
        expect(stdout.trim()).toMatch(/^\d+\.\d+\.\d+/)
        expect(stderr.trim()).toBe('')
      })

      await test.step('CLI-COMMANDS-VERSION-002: aliases produce byte-identical stdout', async () => {
        const longFlag = await captureCliCommand('--version')
        const shortFlag = await captureCliCommand('-v')
        const subcommand = await captureCliCommand('version')
        expect(longFlag.stdout).toBe(shortFlag.stdout)
        expect(longFlag.stdout).toBe(subcommand.stdout)
      })

      await test.step('CLI-COMMANDS-VERSION-003: --version + unrelated flags still exits 0', async () => {
        const { stdout, exitCode } = await captureCliCommand('--version', ['--watch', '--output=x'])
        expect(exitCode).toBe(0)
        expect(stdout.trim()).toMatch(/^\d+\.\d+\.\d+/)
      })

      await test.step('CLI-COMMANDS-VERSION-004: --version performs no network request', async () => {
        const start = Date.now()
        const { stdout, exitCode } = await captureCliCommand('--version', [], {
          env: { SOVRIUM_UPDATE_API_HOST: '192.0.2.1' },
          timeout: 5000,
        })
        const elapsedMs = Date.now() - start
        expect(exitCode).toBe(0)
        expect(stdout.trim()).toMatch(/^\d+\.\d+\.\d+/)
        expect(elapsedMs).toBeLessThan(3000)
      })
    }
  )
})
