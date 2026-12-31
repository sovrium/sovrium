/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { captureCliCommand } from '@/specs/fixtures/cli'

/**
 * E2E Tests for `sovrium schema` Command Surface (Invocation Contract)
 *
 * Source: docs/user-stories/as-developer/cli/commands/schema.md
 *
 * These tests cover the *invocation contract* of `sovrium schema`: stream
 * choice (stdout vs file via --output), parent-directory creation, error
 * handling. Behavioral coverage of the JSON Schema contents ($schema/$id
 * metadata, well-formed structure) lives in specs/cli/schema-export.spec.ts
 * under US-CLI-SCHEMA-EXPORT.
 */

test.describe('US-CLI-COMMANDS-SCHEMA: `sovrium schema` Command Surface', () => {
  // ─── @spec tests ──────────────────────────────────────────────────────────

  test(
    'CLI-COMMANDS-SCHEMA-001: `sovrium schema` (no flag) exits 0 and writes JSON to stdout',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The CLI is available
      // WHEN: `sovrium schema` is invoked with no flags
      const { stdout, exitCode } = await captureCliCommand('schema', [], { timeout: 60_000 })

      // THEN: Exits 0 and stdout contains JSON output
      expect(exitCode).toBe(0)
      expect(stdout.length).toBeGreaterThan(0)
      expect(stdout.trim().startsWith('{')).toBe(true)
    }
  )

  test(
    'CLI-COMMANDS-SCHEMA-002: stdout output is well-formed JSON parseable by JSON.parse',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The CLI is available
      // WHEN: `sovrium schema` is invoked with no flags
      const { stdout } = await captureCliCommand('schema', [], { timeout: 60_000 })

      // THEN: stdout parses successfully as JSON
      expect(() => JSON.parse(stdout)).not.toThrow()
      const parsed = JSON.parse(stdout)
      expect(typeof parsed).toBe('object')
      expect(parsed).not.toBeNull()
    }
  )

  test(
    'CLI-COMMANDS-SCHEMA-003: `--output <path>` writes to file and exits 0',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An empty workspace
      const workspace = await mkdtemp(join(tmpdir(), 'sovrium-schema-out-'))
      const outputPath = join(workspace, 'app.schema.json')
      try {
        // WHEN: `sovrium schema --output <path>` is invoked
        const { exitCode } = await captureCliCommand('schema', ['--output', outputPath], {
          timeout: 60_000,
        })

        // THEN: Exits 0 and the output file exists with valid JSON
        expect(exitCode).toBe(0)
        expect(existsSync(outputPath)).toBe(true)
        const fileContent = await readFile(outputPath, 'utf-8')
        expect(() => JSON.parse(fileContent)).not.toThrow()
      } finally {
        await rm(workspace, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SCHEMA-004: `--output` creates missing parent directories',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A workspace with a path that includes non-existent parent dirs
      const workspace = await mkdtemp(join(tmpdir(), 'sovrium-schema-mkdir-'))
      const nestedPath = join(workspace, 'deep', 'nested', 'app.schema.json')
      try {
        // WHEN: `sovrium schema --output <nested-path>` is invoked
        const { exitCode } = await captureCliCommand('schema', ['--output', nestedPath], {
          timeout: 60_000,
        })

        // THEN: Exits 0 and the file (with all parents) was created
        expect(exitCode).toBe(0)
        expect(existsSync(nestedPath)).toBe(true)
      } finally {
        await rm(workspace, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-SCHEMA-005: `--output <unwritable-path>` exits non-zero with clear error',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A path under a directory the process cannot write to
      // /proc is read-only on Linux; on macOS, /dev is restricted similarly.
      // Use an obviously-non-writable path that exists on both.
      const unwritablePath = '/proc/sovrium-cannot-write-here.json'

      // WHEN: `sovrium schema --output <unwritable>` is invoked
      const { stderr, exitCode } = await captureCliCommand('schema', ['--output', unwritablePath], {
        timeout: 60_000,
      })

      // THEN: Exits non-zero and stderr reports a real error
      expect(exitCode).not.toBe(0)
      expect(stderr.length).toBeGreaterThan(0)
    }
  )

  test(
    'CLI-COMMANDS-SCHEMA-006: stdout is clean enough for shell redirection (no log noise)',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The CLI is available
      // WHEN: `sovrium schema` is invoked
      const { stdout } = await captureCliCommand('schema', [], { timeout: 60_000 })

      // THEN: The entire stdout is valid JSON (no log lines mixed in before/after)
      const trimmed = stdout.trim()
      expect(trimmed.startsWith('{')).toBe(true)
      expect(trimmed.endsWith('}')).toBe(true)
      expect(() => JSON.parse(trimmed)).not.toThrow()
    }
  )

  // ─── @regression test (consolidates all @spec behaviors) ──────────────────

  test(
    'CLI-COMMANDS-SCHEMA-REGRESSION: full `sovrium schema` invocation-contract workflow',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)

      await test.step('CLI-COMMANDS-SCHEMA-001: no flag exits 0 with JSON stdout', async () => {
        const { stdout, exitCode } = await captureCliCommand('schema', [], { timeout: 60_000 })
        expect(exitCode).toBe(0)
        expect(stdout.trim().startsWith('{')).toBe(true)
      })

      await test.step('CLI-COMMANDS-SCHEMA-002: stdout is parseable JSON', async () => {
        const { stdout } = await captureCliCommand('schema', [], { timeout: 60_000 })
        expect(() => JSON.parse(stdout)).not.toThrow()
      })

      await test.step('CLI-COMMANDS-SCHEMA-003: --output writes to file', async () => {
        const workspace = await mkdtemp(join(tmpdir(), 'sovrium-schema-reg3-'))
        const outputPath = join(workspace, 'app.schema.json')
        try {
          const { exitCode } = await captureCliCommand('schema', ['--output', outputPath], {
            timeout: 60_000,
          })
          expect(exitCode).toBe(0)
          expect(existsSync(outputPath)).toBe(true)
        } finally {
          await rm(workspace, { recursive: true, force: true })
        }
      })

      await test.step('CLI-COMMANDS-SCHEMA-004: --output creates missing parents', async () => {
        const workspace = await mkdtemp(join(tmpdir(), 'sovrium-schema-reg4-'))
        const nestedPath = join(workspace, 'deep', 'nested', 'app.schema.json')
        try {
          const { exitCode } = await captureCliCommand('schema', ['--output', nestedPath], {
            timeout: 60_000,
          })
          expect(exitCode).toBe(0)
          expect(existsSync(nestedPath)).toBe(true)
        } finally {
          await rm(workspace, { recursive: true, force: true })
        }
      })

      await test.step('CLI-COMMANDS-SCHEMA-005: unwritable --output exits non-zero', async () => {
        const { stderr, exitCode } = await captureCliCommand(
          'schema',
          ['--output', '/proc/sovrium-cannot-write-here.json'],
          { timeout: 60_000 }
        )
        expect(exitCode).not.toBe(0)
        expect(stderr.length).toBeGreaterThan(0)
      })

      await test.step('CLI-COMMANDS-SCHEMA-006: stdout is clean for redirection', async () => {
        const { stdout } = await captureCliCommand('schema', [], { timeout: 60_000 })
        const trimmed = stdout.trim()
        expect(trimmed.startsWith('{')).toBe(true)
        expect(trimmed.endsWith('}')).toBe(true)
        expect(() => JSON.parse(trimmed)).not.toThrow()
      })
    }
  )
})
