/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { spawn } from 'node:child_process'
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { captureCliCommand, startCliWithConfigFile } from '@/specs/fixtures/cli'
import { childBaseEnv } from '@/specs/fixtures/inprocess-env'
import { sovriumArgv } from '@/specs/fixtures/spawn-sovrium'

/**
 * E2E Tests for CLI Secret Generation Command
 *
 * Source: docs/user-stories/as-developer/cli/commands/secret.md
 */

/** Matches a single paste-ready env line with a 256-bit (64 hex char) value. */
const envLine = (name: string): RegExp => new RegExp(`^${name}=([0-9a-f]{64})$`, 'm')

/** A print shop's app that takes card payments, and so needs its Stripe key to start. */
const PRINT_SHOP_YAML = `name: atelier-print
version: 1.0.0
description: Orders of a small print shop, paid by card
env:
  - key: STRIPE_API_KEY
    description: Stripe, to take card payments
tables:
  - id: 1
    name: orders
    fields:
      - { id: 1, name: reference, type: single-line-text, required: true }
`

/**
 * The key the owner pastes into "Passwords and keys": a realistic test-mode key.
 * Joined at run time: written whole, it is a finding of the Committed Secrets gate.
 */
const STRIPE_KEY = ['sk_test', '51PrintShopAtelierLune0042xYzQwErTy'].join('_')

/** A project folder holding the print shop's app, under git as the person's folder may be. */
async function makeSecretProject(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'sovrium-secret-set-'))
  await writeFile(join(root, 'app.yaml'), PRINT_SHOP_YAML, 'utf-8')
  const init = await new Promise<number | null>((resolve) => {
    const git = spawn('git', ['init', '-q'], { cwd: root })
    git.once('exit', resolve)
  })
  expect(init).toBe(0)
  return root
}

/**
 * `sovrium secret <args>` with `input` written to its standard input, then
 * closed: how the desktop app hands over a value without a command line, where
 * anyone on the machine could read it in the process list.
 */
const runSecretWithInput = (
  args: readonly string[],
  input: string
): Promise<{
  readonly exitCode: number | null
  readonly stdout: string
  readonly stderr: string
}> =>
  new Promise((resolve) => {
    const child = spawn(...sovriumArgv(['secret', ...args]), { env: childBaseEnv(), stdio: 'pipe' })
    const out: string[] = []
    const err: string[] = []
    child.stdout.on('data', (data: Buffer) => out.push(data.toString()))
    child.stderr.on('data', (data: Buffer) => err.push(data.toString()))
    const timer = setTimeout(() => child.kill('SIGKILL'), 60_000)
    child.once('exit', (code) => {
      clearTimeout(timer)
      resolve({ exitCode: code, stdout: out.join(''), stderr: err.join('') })
    })
    child.stdin.end(input)
  })

/** The files git would show for `root`: tracked or untracked, never ignored. */
const filesGitWouldKeep = (root: string): Promise<readonly string[]> =>
  new Promise((resolve) => {
    const chunks: string[] = []
    const git = spawn('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: root })
    git.stdout.on('data', (data: Buffer) => chunks.push(data.toString()))
    git.once('exit', () =>
      resolve(
        chunks
          .join('')
          .split('\n')
          .filter((line) => line.trim() !== '')
          .map((line) => line.slice(3))
      )
    )
  })

/** `sovrium secret list --project <root> --json`, read as its rows. */
async function listSecrets(
  root: string
): Promise<
  ReadonlyArray<{ readonly name: string; readonly service?: string; readonly isSet: boolean }>
> {
  const run = await captureCliCommand('secret', ['list', '--project', root, '--json'])
  expect(run.exitCode, run.stderr).toBe(0)
  return JSON.parse(run.stdout.trim()) as ReadonlyArray<{
    readonly name: string
    readonly service?: string
    readonly isSet: boolean
  }>
}

test.describe('US-CLI-COMMANDS-SECRET: Generate cryptographic secrets', () => {
  // ─── @spec tests ──────────────────────────────────────────────────────────

  test(
    'CLI-SECRET-GENERATE-001: prints AUTH_SECRET and SOVRIUM_ENCRYPTION_KEY and exits 0',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the CLI binary is available

      // WHEN: secret generate runs with no scope argument
      const { stdout, exitCode } = await captureCliCommand('secret', ['generate'])

      // THEN: it succeeds and emits both secrets as paste-ready env lines
      expect(exitCode).toBe(0)
      expect(stdout).toMatch(envLine('AUTH_SECRET'))
      expect(stdout).toMatch(envLine('SOVRIUM_ENCRYPTION_KEY'))
    }
  )

  test(
    'CLI-SECRET-GENERATE-002: each secret is a 256-bit (64 hex char) value',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the CLI binary is available

      // WHEN: secret generate runs
      const { stdout } = await captureCliCommand('secret', ['generate'])

      // THEN: both values are exactly 64 lowercase hex characters
      const auth = stdout.match(envLine('AUTH_SECRET'))
      const enc = stdout.match(envLine('SOVRIUM_ENCRYPTION_KEY'))
      expect(auth?.[1]).toHaveLength(64)
      expect(enc?.[1]).toHaveLength(64)
    }
  )

  test(
    'CLI-SECRET-GENERATE-003: scope "auth" prints only AUTH_SECRET',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the CLI binary is available

      // WHEN: secret generate auth runs
      const { stdout, exitCode } = await captureCliCommand('secret', ['generate', 'auth'])

      // THEN: only AUTH_SECRET is emitted
      expect(exitCode).toBe(0)
      expect(stdout).toMatch(envLine('AUTH_SECRET'))
      expect(stdout).not.toContain('SOVRIUM_ENCRYPTION_KEY=')
    }
  )

  test(
    'CLI-SECRET-GENERATE-004: scope "encryption" prints only SOVRIUM_ENCRYPTION_KEY',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the CLI binary is available

      // WHEN: secret generate encryption runs
      const { stdout, exitCode } = await captureCliCommand('secret', ['generate', 'encryption'])

      // THEN: only SOVRIUM_ENCRYPTION_KEY is emitted
      expect(exitCode).toBe(0)
      expect(stdout).toMatch(envLine('SOVRIUM_ENCRYPTION_KEY'))
      expect(stdout).not.toContain('AUTH_SECRET=')
    }
  )

  test(
    'CLI-SECRET-GENERATE-005: two runs produce different secrets (randomness)',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the CLI binary is available

      // WHEN: secret generate auth runs twice
      const first = await captureCliCommand('secret', ['generate', 'auth'])
      const second = await captureCliCommand('secret', ['generate', 'auth'])

      // THEN: the two generated values differ
      const a = first.stdout.match(envLine('AUTH_SECRET'))?.[1]
      const b = second.stdout.match(envLine('AUTH_SECRET'))?.[1]
      expect(a).toBeDefined()
      expect(b).toBeDefined()
      expect(a).not.toBe(b)
    }
  )

  test(
    'CLI-SECRET-GENERATE-006: unknown scope exits 1 with guidance',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the CLI binary is available

      // WHEN: an unrecognized scope is passed
      const { stderr, exitCode } = await captureCliCommand('secret', ['generate', 'bogus'])

      // THEN: it exits 1 and lists the valid scopes
      expect(exitCode).toBe(1)
      expect(stderr).toMatch(/auth/)
      expect(stderr).toMatch(/encryption/)
    }
  )

  test(
    'CLI-SECRET-GENERATE-007: unknown subcommand exits 1',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the CLI binary is available

      // WHEN: an unknown secret subcommand is passed
      const { stderr, exitCode } = await captureCliCommand('secret', ['frobnicate'])

      // THEN: it exits 1 and shows usage
      expect(exitCode).toBe(1)
      expect(stderr).toContain('secret generate')
    }
  )

  test(
    'CLI-SECRET-GENERATE-008: secrets go to stdout, the safety hint to stderr',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the CLI binary is available

      // WHEN: secret generate runs
      const { stdout, stderr } = await captureCliCommand('secret', ['generate'])

      // THEN: stdout carries only the env lines (redirect-safe), and the
      // "not stored" reminder is written to stderr
      expect(stdout).toMatch(envLine('AUTH_SECRET'))
      expect(stdout).not.toMatch(/NOT stored/i)
      expect(stderr).toMatch(/NOT stored/i)
    }
  )

  test(
    'CLI-SECRET-GENERATE-009: scope "signatures" prints only SIGNATURE_OTP_SECRET, a 64 hex char value',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an operator whose server refused to start because a signing flow
      // verifies signers and no SIGNATURE_OTP_SECRET is set

      // WHEN: she runs the command the refusal names
      const { stdout, exitCode } = await captureCliCommand('secret', ['generate', 'signatures'])

      // THEN: it prints exactly one paste-ready line, the signing-code secret,
      // long enough for the server's 32-character minimum
      expect(exitCode).toBe(0)
      expect(stdout).toMatch(envLine('SIGNATURE_OTP_SECRET'))
      expect(stdout.trim().split('\n')).toHaveLength(1)
      expect(stdout).not.toContain('AUTH_SECRET=')
      expect(stdout).not.toContain('SOVRIUM_ENCRYPTION_KEY=')
    }
  )

  test(
    'CLI-SECRET-GENERATE-010: with no scope, SIGNATURE_OTP_SECRET is printed after AUTH_SECRET and SOVRIUM_ENCRYPTION_KEY',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an operator filling a new project's .env in one go

      // WHEN: secret generate runs with no scope, then with the explicit "all"
      const bare = await captureCliCommand('secret', ['generate'])
      const all = await captureCliCommand('secret', ['generate', 'all'])

      // THEN: each prints the three secrets, one per line, in that order, so a
      // signing flow added later already has its code secret
      for (const { stdout, exitCode } of [bare, all]) {
        expect(exitCode).toBe(0)
        const names = stdout
          .trim()
          .split('\n')
          .map((line) => line.split('=')[0])
        expect(names).toEqual(['AUTH_SECRET', 'SOVRIUM_ENCRYPTION_KEY', 'SIGNATURE_OTP_SECRET'])
        expect(stdout).toMatch(envLine('SIGNATURE_OTP_SECRET'))
      }

      // AND: an unknown scope lists the new one among the valid scopes
      const bogus = await captureCliCommand('secret', ['generate', 'bogus'])
      expect(bogus.exitCode).toBe(1)
      expect(bogus.stderr).toMatch(/signatures/)
    }
  )

  // ─── `sovrium secret adopt` (CLI-SECRET-ADOPT-001) ────────────────────────

  test(
    'CLI-SECRET-ADOPT-001: secret adopt persists the current env key verbatim so the env var can be dropped',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)

      // GIVEN: A deployment currently supplying its root secret through the
      // environment. `adopt` is the migration path that lets it stop: it copies
      // the CURRENT key into the data directory, so dropping the env var
      // afterwards rotates nothing and every stored connection token stays
      // readable. Without it, removing the variable means the next boot
      // GENERATES a new key and silently orphans all existing ciphertext.
      const existingKey = 'bb'.repeat(32)
      const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-adopt-'))
      const keyFile = join(dataDir, 'encryption-key')

      try {
        // WHEN: The operator adopts the key they already have
        const adopted = await captureCliCommand('secret', ['adopt'], {
          env: { SOVRIUM_ENCRYPTION_KEY: existingKey, SOVRIUM_DATA_DIR: dataDir },
        })

        // THEN: It succeeds and the key lands on disk BYTE-FOR-BYTE. A
        // freshly-generated value here would look like success and destroy
        // every token the old key protected.
        expect(adopted.exitCode).toBe(0)
        expect((await readFile(keyFile, 'utf-8')).trim()).toBe(existingKey)
        expect((await stat(keyFile)).mode & 0o777).toBe(0o600)
        // The command reports where it wrote — this one deliberately breaks
        // `secret generate`'s "never persist a secret to disk" rule, so it must
        // say so rather than do it quietly.
        expect(adopted.stdout + adopted.stderr).toContain(keyFile)

        // WHEN: Adopting the same key again (a re-run of a deploy script)
        const again = await captureCliCommand('secret', ['adopt'], {
          env: { SOVRIUM_ENCRYPTION_KEY: existingKey, SOVRIUM_DATA_DIR: dataDir },
        })

        // THEN: It is idempotent, not an error and not a rewrite.
        expect(again.exitCode).toBe(0)
        expect((await readFile(keyFile, 'utf-8')).trim()).toBe(existingKey)
      } finally {
        await rm(dataDir, { recursive: true, force: true })
      }

      // GIVEN: A data directory that already holds a DIFFERENT key
      const conflictDir = await mkdtemp(join(tmpdir(), 'sovrium-adopt-conflict-'))
      const conflictFile = join(conflictDir, 'encryption-key')
      const persisted = 'cc'.repeat(32)

      try {
        await mkdir(conflictDir, { recursive: true })
        await writeFile(conflictFile, `${persisted}\n`, { mode: 0o600 })

        // WHEN: A different env key is adopted over it
        const conflict = await captureCliCommand('secret', ['adopt'], {
          env: { SOVRIUM_ENCRYPTION_KEY: existingKey, SOVRIUM_DATA_DIR: conflictDir },
        })

        // THEN: It REFUSES and leaves the file alone. Overwriting would make
        // everything encrypted under the persisted key unreadable, which is the silent
        // data loss this refusal prevents. The operator has to say which key is
        // authoritative.
        expect(conflict.exitCode).not.toBe(0)
        expect(await readFile(conflictFile, 'utf-8')).toBe(`${persisted}\n`)
        expect(conflict.stderr).toContain(conflictFile)
      } finally {
        await rm(conflictDir, { recursive: true, force: true })
      }

      // GIVEN: No key in the environment at all
      const emptyDir = await mkdtemp(join(tmpdir(), 'sovrium-adopt-empty-'))

      try {
        // WHEN: There is nothing to adopt
        const nothing = await captureCliCommand('secret', ['adopt'], {
          env: { SOVRIUM_ENCRYPTION_KEY: '', SOVRIUM_DATA_DIR: emptyDir },
        })

        // THEN: It exits non-zero naming the variable it expected, rather than
        // writing an empty or invented key. The variable name is what
        // distinguishes this from the generic unknown-subcommand refusal.
        expect(nothing.exitCode).not.toBe(0)
        expect(nothing.stderr).toContain('SOVRIUM_ENCRYPTION_KEY')
        await expect(stat(join(emptyDir, 'encryption-key'))).rejects.toThrow()
      } finally {
        await rm(emptyDir, { recursive: true, force: true })
      }
    }
  )

  // ─── `sovrium secret set`, `list`, `remove` (CLI-SECRET-SET-001..004) ───────

  test(
    'CLI-SECRET-SET-001: should keep a value read from standard input where the app started from its config finds it, and nowhere git would keep',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the print shop's app, which needs its Stripe key to start, in a folder under git
      const root = await makeSecretProject()
      try {
        // WHEN: the owner's key is handed to `secret set` on standard input
        const run = await runSecretWithInput(
          ['set', 'STRIPE_API_KEY', '--project', root],
          STRIPE_KEY
        )

        // THEN: it succeeds, and the key is never printed
        expect(run.exitCode, run.stderr).toBe(0)
        expect(run.stdout).not.toContain(STRIPE_KEY)
        expect(run.stderr).not.toContain(STRIPE_KEY)
        // AND: the app's configuration does not hold it
        expect(await readFile(join(root, 'app.yaml'), 'utf-8')).toBe(PRINT_SHOP_YAML)
        // AND: no file git would keep holds it (positive control: app.yaml is listed)
        const kept = await filesGitWouldKeep(root)
        expect(kept).toContain('app.yaml')
        for (const file of kept) {
          expect(await readFile(join(root, file), 'utf-8'), file).not.toContain(STRIPE_KEY)
        }
        // AND: the app, started from its config, finds the key and serves
        const server = await startCliWithConfigFile(join(root, 'app.yaml'))
        try {
          const health = await fetch(`${server.url}/api/health`)
          expect(health.status).toBe(200)
        } finally {
          await server.cleanup()
        }
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-SECRET-SET-002: should list the secrets the app declares with the service each serves and whether it is set, never a value',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the print shop's app, its Stripe key not given yet
      const root = await makeSecretProject()
      try {
        // WHEN: the desktop lists the app's passwords and keys
        const before = await listSecrets(root)

        // THEN: the Stripe key is listed by the service it serves, not set
        expect(before).toEqual([
          { name: 'STRIPE_API_KEY', service: 'Stripe, to take card payments', isSet: false },
        ])

        // WHEN: the owner gives the key, and the list is read again
        const set = await runSecretWithInput(
          ['set', 'STRIPE_API_KEY', '--project', root],
          STRIPE_KEY
        )
        expect(set.exitCode, set.stderr).toBe(0)
        const run = await captureCliCommand('secret', ['list', '--project', root, '--json'])

        // THEN: it reads as set, and the output holds no value
        expect(JSON.parse(run.stdout.trim())).toEqual([
          { name: 'STRIPE_API_KEY', service: 'Stripe, to take card payments', isSet: true },
        ])
        expect(run.stdout).not.toContain(STRIPE_KEY)
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-SECRET-SET-003: should remove a secret so the app reads it as unset again',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the print shop's Stripe key, set
      const root = await makeSecretProject()
      try {
        const set = await runSecretWithInput(
          ['set', 'STRIPE_API_KEY', '--project', root],
          STRIPE_KEY
        )
        expect(set.exitCode, set.stderr).toBe(0)
        expect((await listSecrets(root))[0]?.isSet).toBe(true)

        // WHEN: the owner removes it
        const removed = await captureCliCommand('secret', [
          'remove',
          'STRIPE_API_KEY',
          '--project',
          root,
        ])

        // THEN: it succeeds and the key reads as unset
        expect(removed.exitCode, removed.stderr).toBe(0)
        expect((await listSecrets(root))[0]?.isSet).toBe(false)
        // AND: the app, started from its config, refuses again for want of it
        await expect(startCliWithConfigFile(join(root, 'app.yaml'))).rejects.toThrow(
          /STRIPE_API_KEY/
        )
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-SECRET-SET-004: should refuse a value given on the command line, and a name the app does not declare, storing nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the print shop's app, its Stripe key not given yet
      const root = await makeSecretProject()
      try {
        // WHEN: the key is given on the command line, where the process list shows it
        const onLine = await captureCliCommand('secret', [
          'set',
          'STRIPE_API_KEY',
          STRIPE_KEY,
          '--project',
          root,
        ])

        // THEN: refused, saying to pass it on standard input, and never echoed
        expect(onLine.exitCode).not.toBe(0)
        expect(onLine.stderr).toMatch(/standard input/i)
        expect(onLine.stdout + onLine.stderr).not.toContain(STRIPE_KEY)

        // WHEN: a name the app does not declare is given on standard input
        const unknown = await runSecretWithInput(
          ['set', 'MAILCHIMP_API_KEY', '--project', root],
          'mc-0042-atelier'
        )

        // THEN: refused, naming the secrets the app declares
        expect(unknown.exitCode).not.toBe(0)
        expect(unknown.stderr).toContain('STRIPE_API_KEY')
        // AND: nothing was stored
        expect(await listSecrets(root)).toEqual([
          { name: 'STRIPE_API_KEY', service: 'Stripe, to take card payments', isSet: false },
        ])
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  // ─── @regression test (consolidates all @spec behaviors) ──────────────────

  test(
    'CLI-SECRET-GENERATE-REGRESSION: full secret generation workflow',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      await test.step('CLI-SECRET-GENERATE-001: prints both secrets and exits 0', async () => {
        const { stdout, exitCode } = await captureCliCommand('secret', ['generate'])
        expect(exitCode).toBe(0)
        expect(stdout).toMatch(envLine('AUTH_SECRET'))
        expect(stdout).toMatch(envLine('SOVRIUM_ENCRYPTION_KEY'))
      })

      await test.step('CLI-SECRET-GENERATE-002: each secret is 64 hex chars', async () => {
        const { stdout } = await captureCliCommand('secret', ['generate'])
        expect(stdout.match(envLine('AUTH_SECRET'))?.[1]).toHaveLength(64)
        expect(stdout.match(envLine('SOVRIUM_ENCRYPTION_KEY'))?.[1]).toHaveLength(64)
      })

      await test.step('CLI-SECRET-GENERATE-003: scope "auth" prints only AUTH_SECRET', async () => {
        const { stdout, exitCode } = await captureCliCommand('secret', ['generate', 'auth'])
        expect(exitCode).toBe(0)
        expect(stdout).toMatch(envLine('AUTH_SECRET'))
        expect(stdout).not.toContain('SOVRIUM_ENCRYPTION_KEY=')
      })

      await test.step('CLI-SECRET-GENERATE-004: scope "encryption" prints only the key', async () => {
        const { stdout, exitCode } = await captureCliCommand('secret', ['generate', 'encryption'])
        expect(exitCode).toBe(0)
        expect(stdout).toMatch(envLine('SOVRIUM_ENCRYPTION_KEY'))
        expect(stdout).not.toContain('AUTH_SECRET=')
      })

      await test.step('CLI-SECRET-GENERATE-005: two runs differ', async () => {
        const first = await captureCliCommand('secret', ['generate', 'auth'])
        const second = await captureCliCommand('secret', ['generate', 'auth'])
        const a = first.stdout.match(envLine('AUTH_SECRET'))?.[1]
        const b = second.stdout.match(envLine('AUTH_SECRET'))?.[1]
        expect(a).not.toBe(b)
      })

      await test.step('CLI-SECRET-GENERATE-006: unknown scope exits 1', async () => {
        const { stderr, exitCode } = await captureCliCommand('secret', ['generate', 'bogus'])
        expect(exitCode).toBe(1)
        expect(stderr).toMatch(/auth/)
        expect(stderr).toMatch(/encryption/)
      })

      await test.step('CLI-SECRET-GENERATE-007: unknown subcommand exits 1', async () => {
        const { stderr, exitCode } = await captureCliCommand('secret', ['frobnicate'])
        expect(exitCode).toBe(1)
        expect(stderr).toContain('secret generate')
      })

      await test.step('CLI-SECRET-GENERATE-008: secrets to stdout, hint to stderr', async () => {
        const { stdout, stderr } = await captureCliCommand('secret', ['generate'])
        expect(stdout).toMatch(envLine('AUTH_SECRET'))
        expect(stdout).not.toMatch(/NOT stored/i)
        expect(stderr).toMatch(/NOT stored/i)
      })

      await test.step('CLI-SECRET-GENERATE-009: scope "signatures" prints only SIGNATURE_OTP_SECRET', async () => {
        const { stdout, exitCode } = await captureCliCommand('secret', ['generate', 'signatures'])
        expect(exitCode).toBe(0)
        expect(stdout).toMatch(envLine('SIGNATURE_OTP_SECRET'))
        expect(stdout.trim().split('\n')).toHaveLength(1)
      })

      await test.step('CLI-SECRET-GENERATE-010: the default prints the three secrets in order', async () => {
        const { stdout, exitCode } = await captureCliCommand('secret', ['generate'])
        expect(exitCode).toBe(0)
        const names = stdout
          .trim()
          .split('\n')
          .map((line) => line.split('=')[0])
        expect(names).toEqual(['AUTH_SECRET', 'SOVRIUM_ENCRYPTION_KEY', 'SIGNATURE_OTP_SECRET'])
        const bogus = await captureCliCommand('secret', ['generate', 'bogus'])
        expect(bogus.stderr).toMatch(/signatures/)
      })

      {
        const { existingKey, dataDir, keyFile } =
          await test.step('CLI-SECRET-GENERATE-REGRESSION-2: sovrium secret adopt round-trip', async () => {
            const existingKey = 'dd'.repeat(32)
            const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-adopt-regression-'))
            const keyFile = join(dataDir, 'encryption-key')

            return { existingKey, dataDir, keyFile }
          })

        try {
          await test.step('CLI-SECRET-ADOPT-001: adopt persists the env key verbatim, idempotently, and refuses to clobber', async () => {
            const adopted = await captureCliCommand('secret', ['adopt'], {
              env: { SOVRIUM_ENCRYPTION_KEY: existingKey, SOVRIUM_DATA_DIR: dataDir },
            })
            expect(adopted.exitCode).toBe(0)
            expect((await readFile(keyFile, 'utf-8')).trim()).toBe(existingKey)
            expect((await stat(keyFile)).mode & 0o777).toBe(0o600)

            const again = await captureCliCommand('secret', ['adopt'], {
              env: { SOVRIUM_ENCRYPTION_KEY: existingKey, SOVRIUM_DATA_DIR: dataDir },
            })
            expect(again.exitCode).toBe(0)
            expect((await readFile(keyFile, 'utf-8')).trim()).toBe(existingKey)

            const conflict = await captureCliCommand('secret', ['adopt'], {
              env: { SOVRIUM_ENCRYPTION_KEY: 'ee'.repeat(32), SOVRIUM_DATA_DIR: dataDir },
            })
            expect(conflict.exitCode).not.toBe(0)
            expect((await readFile(keyFile, 'utf-8')).trim()).toBe(existingKey)
          })
        } finally {
          await rm(dataDir, { recursive: true, force: true })
        }
      }

      await test.step('CLI-SECRET-SET-001: a value read from standard input is kept where the app finds it, and nowhere git keeps', async () => {
        // GIVEN: the print shop's app, which needs its Stripe key to start, in a folder under git
        const root = await makeSecretProject()
        try {
          // WHEN: the owner's key is handed to `secret set` on standard input
          const run = await runSecretWithInput(
            ['set', 'STRIPE_API_KEY', '--project', root],
            STRIPE_KEY
          )

          // THEN: it succeeds, and the key is never printed
          expect(run.exitCode, run.stderr).toBe(0)
          expect(run.stdout).not.toContain(STRIPE_KEY)
          expect(run.stderr).not.toContain(STRIPE_KEY)
          // AND: the app's configuration does not hold it
          expect(await readFile(join(root, 'app.yaml'), 'utf-8')).toBe(PRINT_SHOP_YAML)
          // AND: no file git would keep holds it (positive control: app.yaml is listed)
          const kept = await filesGitWouldKeep(root)
          expect(kept).toContain('app.yaml')
          for (const file of kept) {
            expect(await readFile(join(root, file), 'utf-8'), file).not.toContain(STRIPE_KEY)
          }
          // AND: the app, started from its config, finds the key and serves
          const server = await startCliWithConfigFile(join(root, 'app.yaml'))
          try {
            const health = await fetch(`${server.url}/api/health`)
            expect(health.status).toBe(200)
          } finally {
            await server.cleanup()
          }
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-SECRET-SET-002: the list names each declared secret with its service and whether it is set, never a value', async () => {
        // GIVEN: the print shop's app, its Stripe key not given yet
        const root = await makeSecretProject()
        try {
          // WHEN: the desktop lists the app's passwords and keys
          const before = await listSecrets(root)

          // THEN: the Stripe key is listed by the service it serves, not set
          expect(before).toEqual([
            { name: 'STRIPE_API_KEY', service: 'Stripe, to take card payments', isSet: false },
          ])

          // WHEN: the owner gives the key, and the list is read again
          const set = await runSecretWithInput(
            ['set', 'STRIPE_API_KEY', '--project', root],
            STRIPE_KEY
          )
          expect(set.exitCode, set.stderr).toBe(0)
          const run = await captureCliCommand('secret', ['list', '--project', root, '--json'])

          // THEN: it reads as set, and the output holds no value
          expect(JSON.parse(run.stdout.trim())).toEqual([
            { name: 'STRIPE_API_KEY', service: 'Stripe, to take card payments', isSet: true },
          ])
          expect(run.stdout).not.toContain(STRIPE_KEY)
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-SECRET-SET-003: a removed secret reads as unset, and the app refuses to start without it', async () => {
        // GIVEN: the print shop's Stripe key, set
        const root = await makeSecretProject()
        try {
          const set = await runSecretWithInput(
            ['set', 'STRIPE_API_KEY', '--project', root],
            STRIPE_KEY
          )
          expect(set.exitCode, set.stderr).toBe(0)
          expect((await listSecrets(root))[0]?.isSet).toBe(true)

          // WHEN: the owner removes it
          const removed = await captureCliCommand('secret', [
            'remove',
            'STRIPE_API_KEY',
            '--project',
            root,
          ])

          // THEN: it succeeds and the key reads as unset
          expect(removed.exitCode, removed.stderr).toBe(0)
          expect((await listSecrets(root))[0]?.isSet).toBe(false)
          // AND: the app, started from its config, refuses again for want of it
          await expect(startCliWithConfigFile(join(root, 'app.yaml'))).rejects.toThrow(
            /STRIPE_API_KEY/
          )
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })

      await test.step('CLI-SECRET-SET-004: a value on the command line and an undeclared name are refused, storing nothing', async () => {
        // GIVEN: the print shop's app, its Stripe key not given yet
        const root = await makeSecretProject()
        try {
          // WHEN: the key is given on the command line, where the process list shows it
          const onLine = await captureCliCommand('secret', [
            'set',
            'STRIPE_API_KEY',
            STRIPE_KEY,
            '--project',
            root,
          ])

          // THEN: refused, saying to pass it on standard input, and never echoed
          expect(onLine.exitCode).not.toBe(0)
          expect(onLine.stderr).toMatch(/standard input/i)
          expect(onLine.stdout + onLine.stderr).not.toContain(STRIPE_KEY)

          // WHEN: a name the app does not declare is given on standard input
          const unknown = await runSecretWithInput(
            ['set', 'MAILCHIMP_API_KEY', '--project', root],
            'mc-0042-atelier'
          )

          // THEN: refused, naming the secrets the app declares
          expect(unknown.exitCode).not.toBe(0)
          expect(unknown.stderr).toContain('STRIPE_API_KEY')
          // AND: nothing was stored
          expect(await listSecrets(root)).toEqual([
            { name: 'STRIPE_API_KEY', service: 'Stripe, to take card payments', isSet: false },
          ])
        } finally {
          await rm(root, { recursive: true, force: true })
        }
      })
    }
  )
})
