/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { captureCliCommand } from '@/specs/fixtures/cli'

/**
 * E2E Tests for `sovrium --help` Command Surface (Invocation Contract)
 *
 * Source: docs/user-stories/as-developer/cli/commands/help.md
 *
 * These tests cover the *invocation contract* of the --help surface: stream
 * choice (stdout vs stderr), alias parity, unknown-flag fallback, exit codes.
 * Output-content coverage (which commands are listed, examples present) lives
 * in specs/cli/help-command.spec.ts under US-CLI-HELP-COMMAND.
 */

test.describe('US-CLI-COMMANDS-HELP: `sovrium --help` Command Surface', () => {
  // ─── @spec tests ──────────────────────────────────────────────────────────

  test(
    'CLI-COMMANDS-HELP-001: --help, -h, and `help` produce identical output and all exit 0',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The CLI is available
      // WHEN: All three help aliases are invoked
      const longFlag = await captureCliCommand('--help')
      const shortFlag = await captureCliCommand('-h')
      const subcommand = await captureCliCommand('help')

      // THEN: All three exit 0 and emit the same stdout
      expect(longFlag.exitCode).toBe(0)
      expect(shortFlag.exitCode).toBe(0)
      expect(subcommand.exitCode).toBe(0)
      expect(longFlag.stdout).toBe(shortFlag.stdout)
      expect(longFlag.stdout).toBe(subcommand.stdout)
    }
  )

  test(
    'CLI-COMMANDS-HELP-002: explicit `--help` writes help to stdout (not stderr)',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The CLI is available
      // WHEN: `sovrium --help` is invoked explicitly
      const { stdout, stderr, exitCode } = await captureCliCommand('--help')

      // THEN: Exits 0, stdout contains help, stderr is empty (shell-pipeable)
      expect(exitCode).toBe(0)
      expect(stdout).toContain('Sovrium CLI')
      expect(stderr.trim()).toBe('')
    }
  )

  test(
    'CLI-COMMANDS-HELP-003: unknown long flag prints error + help text and exits non-zero',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The CLI is available
      // WHEN: An unknown flag is passed
      const { stderr, exitCode } = await captureCliCommand('--not-a-real-flag')

      // THEN: Exits non-zero with an error on stderr
      expect(exitCode).not.toBe(0)
      expect(stderr.length).toBeGreaterThan(0)
    }
  )

  test(
    'CLI-COMMANDS-HELP-004: unknown-flag error message names the offending flag',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The CLI is available
      // WHEN: An unknown flag with a distinctive name is passed
      const { stderr } = await captureCliCommand('--definitely-not-a-flag-xyzzy')

      // THEN: stderr names the offending flag so the user can fix the typo
      expect(stderr.toLowerCase()).toContain('xyzzy')
    }
  )

  test(
    'CLI-COMMANDS-HELP-005: invoking `sovrium` with no args does not crash with unhandled exception',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The CLI is available
      // WHEN: `sovrium` is invoked with literally no arguments — `captureCliCommand`
      // requires a subcommand string, so we pass an empty string to force the
      // "no command" branch in the CLI dispatch.
      const { exitCode, stderr } = await captureCliCommand('', [], { timeout: 5000 })

      // THEN: The CLI either exits cleanly (showing help) or with a defined
      // non-zero status — never with an unhandled-exception banner.
      expect(exitCode).not.toBeNull()
      expect(stderr).not.toMatch(/unhandled exception|UnhandledPromiseRejection/i)
    }
  )

  test(
    'CLI-COMMANDS-HELP-006: every dispatchable command honours --help instead of running',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)

      // GIVEN: The full dispatchable command surface. `--help` is wired per command,
      //        and a command without the wiring treats `--help` as an absent config
      //        and RUNS.
      const commands = [
        'start',
        'dev',
        'build',
        'schema',
        'validate',
        'seed',
        'migrate',
        'init',
        'admin',
        'secret',
        'update',
        'stop',
        'restart',
        'reload',
        'signature',
        'backup',
        'advise',
        'usage',
        'storage',
        'bundle',
        'login',
        'deploy',
        'preview',
        'env',
        'restore',
        'refresh',
        'automations',
        'translations',
        'mcp',
        'changelog',
        'import',
        'render',
        'report',
        'templates',
        'licenses',
        'client',
        'types',
        'skills',
        'docs',
        'library',
        'reindex',
      ] as const

      // WHEN: Each command is invoked with --help, in a throwaway working directory.
      //       The isolation is load-bearing, not hygiene: a command that ran instead
      //       of answering — `init` scaffolding a project into the cwd (see
      //       CLI-COMMANDS-HELP-007), `stop` stopping a server — would damage the
      //       checkout.
      const results = await Promise.all(
        commands.map(async (command) => {
          const cwd = await mkdtemp(join(tmpdir(), 'sovrium-help-'))
          try {
            const { stdout, exitCode } = await captureCliCommand(command, ['--help'], { cwd })
            return { command, stdout, exitCode }
          } finally {
            await rm(cwd, { recursive: true, force: true })
          }
        })
      )

      // THEN: Each one prints its own usage block and exits 0. Reported as a
      //       single list so a failure names EVERY command still missing the
      //       wiring rather than stopping at the first.
      const offenders = results
        .filter((result) => result.exitCode !== 0 || !result.stdout.includes('Usage:'))
        .map((result) => `${result.command} (exit ${result.exitCode})`)
      expect(offenders).toEqual([])
    }
  )

  test(
    'CLI-COMMANDS-HELP-007: `init --help` prints help and scaffolds nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A working directory holding a file a user would not want replaced
      const cwd = await mkdtemp(join(tmpdir(), 'sovrium-help-init-'))
      const claudeMd = join(cwd, 'CLAUDE.md')
      await writeFile(claudeMd, 'PRE-EXISTING PROJECT NOTES\n', 'utf-8')

      try {
        // WHEN: The user asks `sovrium init` what its options are
        const { stdout, exitCode } = await captureCliCommand('init', ['--help'], { cwd })

        // THEN: It answers the question and touches nothing. Running instead would
        //       scaffold `app.yaml`, `.gitignore`, `.env.example`, `public/` and
        //       `.claude/agents/` and overwrite an existing `CLAUDE.md`, so this is a
        //       data-loss guard, not a discoverability one.
        expect(exitCode).toBe(0)
        expect(stdout).toContain('Usage:')
        expect(await readFile(claudeMd, 'utf-8')).toBe('PRE-EXISTING PROJECT NOTES\n')
        expect(await readdir(cwd)).toEqual(['CLAUDE.md'])
      } finally {
        await rm(cwd, { recursive: true, force: true })
      }
    }
  )

  // ─── @regression test (consolidates all @spec behaviors) ──────────────────

  test(
    'CLI-COMMANDS-HELP-REGRESSION: full `sovrium --help` invocation-contract workflow',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      await test.step('CLI-COMMANDS-HELP-001: aliases produce identical output', async () => {
        const longFlag = await captureCliCommand('--help')
        const shortFlag = await captureCliCommand('-h')
        const subcommand = await captureCliCommand('help')
        expect(longFlag.exitCode).toBe(0)
        expect(shortFlag.exitCode).toBe(0)
        expect(subcommand.exitCode).toBe(0)
        expect(longFlag.stdout).toBe(shortFlag.stdout)
        expect(longFlag.stdout).toBe(subcommand.stdout)
      })

      await test.step('CLI-COMMANDS-HELP-002: explicit --help writes to stdout', async () => {
        const { stdout, stderr, exitCode } = await captureCliCommand('--help')
        expect(exitCode).toBe(0)
        expect(stdout).toContain('Sovrium CLI')
        expect(stderr.trim()).toBe('')
      })

      await test.step('CLI-COMMANDS-HELP-003: unknown flag exits non-zero', async () => {
        const { stderr, exitCode } = await captureCliCommand('--not-a-real-flag')
        expect(exitCode).not.toBe(0)
        expect(stderr.length).toBeGreaterThan(0)
      })

      await test.step('CLI-COMMANDS-HELP-004: unknown-flag error names the flag', async () => {
        const { stderr } = await captureCliCommand('--definitely-not-a-flag-xyzzy')
        expect(stderr.toLowerCase()).toContain('xyzzy')
      })

      await test.step('CLI-COMMANDS-HELP-005: no-args invocation does not crash', async () => {
        const { exitCode, stderr } = await captureCliCommand('', [], { timeout: 5000 })
        expect(exitCode).not.toBeNull()
        expect(stderr).not.toMatch(/unhandled exception|UnhandledPromiseRejection/i)
      })

      {
        await test.step('CLI-COMMANDS-HELP-REGRESSION-2: `--help` is answered by every command and never runs it — CLI-COMMANDS-HELP-006: every command prints its usage and exits 0', async () => {
          const commands = [
            'dev',
            'build',
            'schema',
            'validate',
            'seed',
            'migrate',
            'admin',
            'secret',
            'refresh',
          ] as const
          const results = await Promise.all(
            commands.map(async (command) => {
              const cwd = await mkdtemp(join(tmpdir(), 'sovrium-help-'))
              try {
                const { stdout, exitCode } = await captureCliCommand(command, ['--help'], { cwd })
                return { command, stdout, exitCode }
              } finally {
                await rm(cwd, { recursive: true, force: true })
              }
            })
          )
          const offenders = results
            .filter((result) => result.exitCode !== 0 || !result.stdout.includes('Usage:'))
            .map((result) => `${result.command} (exit ${result.exitCode})`)
          expect(offenders).toEqual([])
        })

        await test.step('CLI-COMMANDS-HELP-007: `init --help` scaffolds nothing', async () => {
          const cwd = await mkdtemp(join(tmpdir(), 'sovrium-help-init-'))
          const claudeMd = join(cwd, 'CLAUDE.md')
          await writeFile(claudeMd, 'PRE-EXISTING PROJECT NOTES\n', 'utf-8')
          try {
            const { exitCode } = await captureCliCommand('init', ['--help'], { cwd })
            expect(exitCode).toBe(0)
            expect(await readFile(claudeMd, 'utf-8')).toBe('PRE-EXISTING PROJECT NOTES\n')
            expect(await readdir(cwd)).toEqual(['CLAUDE.md'])
          } finally {
            await rm(cwd, { recursive: true, force: true })
          }
        })
      }
    }
  )
})
