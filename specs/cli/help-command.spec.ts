/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { sovriumArgv } from '@/specs/fixtures/spawn-sovrium'

/**
 * E2E Tests for CLI Help & Version Commands
 *
 * Source: src/cli/index.ts
 */

// ─── Zero-config `sovrium start` helpers (CLI-ZEROCONF-005..009) ──────────
//
// Module scope rather than inside `describe`: these are pure helpers with no
// closure over test state, and `unicorn/consistent-function-scoping` requires
// it.

/**
 * Build the environment for a genuinely-keyless `sovrium start`.
 *
 * `process.env` is NOT spread. That is deliberate and load-bearing:
 * `playwright.config.ts` mutates `process.env.SOVRIUM_ENCRYPTION_KEY` before
 * workers start, so every child spawned from this suite inherits a key
 * unless the parent env is excluded outright. Spreading it and then
 * assigning `''` would also work, but building the env from an explicit
 * allowlist makes "completely empty environment" literally true and immune
 * to a future harness adding another `SOVRIUM_*` injection.
 *
 * Three entries are harness necessities rather than part of the contract:
 *   - `PATH`/`HOME` — `bun` must be executable and able to reach its cache.
 *   - `PORT=0` — the default 3000 collides across parallel workers and
 *     across concurrent agent worktrees.
 *   - `SOVRIUM_CSS_FILE` — points at the suite's pre-compiled stylesheet when
 *     one exists, so boot does not pay a full Tailwind compile. Unrelated to
 *     secrets.
 *
 * Everything a deployment would normally supply — the encryption key, the
 * auth secret, the database URL, `NODE_ENV` — is absent.
 */
const pristineStartEnv = (extra: Record<string, string> = {}): Record<string, string> => ({
  PATH: process.env.PATH ?? '',
  HOME: process.env.HOME ?? '',
  ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}),
  PORT: '0',
  ...(process.env.TEST_PRECOMPILED_CSS_PATH
    ? { SOVRIUM_CSS_FILE: process.env.TEST_PRECOMPILED_CSS_PATH }
    : {}),
  ...extra,
})

interface StartOutcome {
  /** Combined stdout + stderr captured up to the point of resolution. */
  readonly output: string
  /** Exit code, or `null` when the server booted and was killed by us. */
  readonly exitCode: number | null
  /** True when the startup banner advertised a URL (the server came up). */
  readonly booted: boolean
}

/**
 * Spawn `sovrium start app.yaml` inside `dir` and resolve on whichever comes
 * first: the startup banner advertising a URL (boot succeeded) or the
 * process exiting (boot refused).
 *
 * Running with `cwd: dir` rather than an explicit `SOVRIUM_DATA_DIR` keeps
 * the test faithful to the operator's situation — `./.sovrium/` resolves
 * inside the throwaway directory exactly as it would inside their project —
 * and guarantees the suite never writes a key file into the checkout.
 */
async function startInDir(
  dir: string,
  extraEnv: Record<string, string> = {},
  timeoutMs = 40_000
): Promise<StartOutcome> {
  const child = spawn(...sovriumArgv(['start', 'app.yaml']), {
    cwd: dir,
    env: pristineStartEnv(extraEnv),
    stdio: 'pipe',
  })

  return new Promise<StartOutcome>((resolve) => {
    const chunks: string[] = []
    let settled = false

    const finish = (exitCode: number | null, booted: boolean) => {
      if (settled) return
      settled = true
      clearInterval(poll)
      clearTimeout(timer)
      if (booted) child.kill('SIGTERM')
      resolve({ output: chunks.join(''), exitCode, booted })
    }

    child.stdout?.on('data', (d: Buffer) => chunks.push(d.toString()))
    child.stderr?.on('data', (d: Buffer) => chunks.push(d.toString()))

    const poll = setInterval(() => {
      if (/http:\/\/localhost:\d+/.test(chunks.join(''))) {
        // Let any trailing banner lines flush before we read the output.
        setTimeout(() => finish(null, true), 250)
        clearInterval(poll)
      }
    }, 100)

    child.on('error', () => finish(null, false))
    child.on('exit', (code) => finish(code, false))

    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      finish(null, false)
    }, timeoutMs)
  })
}

/** Create a throwaway project directory containing a minimal `app.yaml`. */
async function makeProjectDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-zeroconf-'))
  await writeFile(join(dir, 'app.yaml'), 'name: zero-env\n', 'utf-8')
  return dir
}

/** POSIX permission bits of a path (e.g. `0o600`). */
const permissionBits = async (path: string): Promise<number> => (await stat(path)).mode & 0o777

test.describe('US-CLI-HELP-COMMAND: Display Help & Version Information', () => {
  // ─── @spec tests ──────────────────────────────────────────────────────────

  test(
    'CLI-HELP-001: sovrium --help shows help and exits 0',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The CLI is available

      // WHEN: The --help flag is passed
      const { stdout, exitCode } = await captureCliCommand('--help')

      // THEN: It exits successfully and shows the help header
      expect(exitCode).toBe(0)
      expect(stdout).toContain('Sovrium CLI')
    }
  )

  test(
    'CLI-HELP-002: sovrium -h shows help and exits 0',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The CLI is available

      // WHEN: The -h flag is passed
      const { stdout, exitCode } = await captureCliCommand('-h')

      // THEN: It exits successfully and shows the help header
      expect(exitCode).toBe(0)
      expect(stdout).toContain('Sovrium CLI')
    }
  )

  test(
    'CLI-HELP-003: sovrium help shows help and exits 0',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The CLI is available

      // WHEN: The help subcommand is passed
      const { stdout, exitCode } = await captureCliCommand('help')

      // THEN: It exits successfully and shows the help header
      expect(exitCode).toBe(0)
      expect(stdout).toContain('Sovrium CLI')
    }
  )

  test(
    'CLI-HELP-004: help lists all commands grouped by purpose',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The CLI is available

      // WHEN: Help is displayed
      const { stdout } = await captureCliCommand('--help')

      // THEN: Commands are presented in purpose-grouped sections
      expect(stdout).toContain('Run:')
      expect(stdout).toContain('Project:')
      expect(stdout).toContain('Operate:')
      // AND: every command is listed, including the previously-hidden ones
      expect(stdout).toContain('start')
      expect(stdout).toContain('sovrium dev')
      expect(stdout).toContain('build')
      expect(stdout).toContain('schema')
      expect(stdout).toContain('validate')
      expect(stdout).toContain('stop')
      expect(stdout).toContain('restart')
      expect(stdout).toContain('reload')
      expect(stdout).toContain('admin create')
      expect(stdout).toContain('secret generate')
      expect(stdout).toContain('--version')
    }
  )

  test(
    'CLI-HELP-007: help documents the essential environment variables',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The CLI is available

      // WHEN: Help is displayed
      const { stdout } = await captureCliCommand('--help')

      // THEN: An Environment variables section documents the essential vars
      expect(stdout).toContain('Environment variables')
      expect(stdout).toContain('DATABASE_URL')
      expect(stdout).toContain('PORT')
      expect(stdout).toContain('BASE_URL')
      expect(stdout).toContain('AUTH_SECRET')
      expect(stdout).toContain('AI_PROVIDER')
      expect(stdout).toContain('STORAGE_PROVIDER')
      // AND: eco levers appear as a family, not var-by-var, with a pointer to
      // the full reference — help is a summary; .env.example is the contract
      expect(stdout).toContain('ECO_*')
      expect(stdout).toContain('.env.example')
    }
  )

  test(
    'CLI-HELP-005: help lists all options (--watch, --output)',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The CLI is available

      // WHEN: Help is displayed
      const { stdout } = await captureCliCommand('--help')

      // THEN: All options are listed in the Options section
      expect(stdout).toContain('Options:')
      expect(stdout).toContain('--version')
      expect(stdout).toContain('-v')
      expect(stdout).toContain('--watch')
      expect(stdout).toContain('-w')
      expect(stdout).toContain('--output')
    }
  )

  test(
    'CLI-HELP-006: help includes usage examples',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The CLI is available

      // WHEN: Help is displayed
      const { stdout } = await captureCliCommand('--help')

      // THEN: Examples section is present with at least one example
      expect(stdout).toContain('Examples:')
      expect(stdout).toContain('sovrium start')
    }
  )

  test(
    'CLI-VERSION-001: sovrium --version prints version and exits 0',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The CLI is available

      // WHEN: The --version flag is passed
      const { stdout, exitCode } = await captureCliCommand('--version')

      // THEN: It exits successfully and prints a semver version string
      expect(exitCode).toBe(0)
      expect(stdout.trim()).toMatch(/^\d+\.\d+\.\d+$/)
    }
  )

  test(
    'CLI-VERSION-002: sovrium -v prints version and exits 0',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The CLI is available

      // WHEN: The -v flag is passed
      const { stdout, exitCode } = await captureCliCommand('-v')

      // THEN: It exits successfully and prints a semver version string
      expect(exitCode).toBe(0)
      expect(stdout.trim()).toMatch(/^\d+\.\d+\.\d+$/)
    }
  )

  test(
    'CLI-VERSION-003: sovrium version prints version and exits 0',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The CLI is available

      // WHEN: The version subcommand is passed
      const { stdout, exitCode } = await captureCliCommand('version')

      // THEN: It exits successfully and prints a semver version string
      expect(exitCode).toBe(0)
      expect(stdout.trim()).toMatch(/^\d+\.\d+\.\d+$/)
    }
  )

  test(
    'CLI-VERSION-004: version output matches package.json version',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The CLI is available and package.json has a version
      const pkg = JSON.parse(await readFile('package.json', 'utf-8'))

      // WHEN: The --version flag is passed
      const { stdout } = await captureCliCommand('--version')

      // THEN: The output matches the version in package.json
      expect(stdout.trim()).toBe(pkg.version)
    }
  )

  // ─── Zero-config entry point (CLI-ZEROCONF-*) ─────────────────────────────

  /**
   * Scrub every secret the CLI must NOT require in order to load.
   *
   * These are passed as EMPTY STRINGS rather than omitted, and that is the
   * whole point of the test. Two layers inject a key into any child spawned
   * from the suite:
   *
   *   1. `playwright.config.ts` mutates `process.env.SOVRIUM_ENCRYPTION_KEY`
   *      before workers start, so every worker inherits it.
   *   2. `captureCliCommand` hard-codes `SOVRIUM_ENCRYPTION_KEY` into the
   *      spawn env, ahead of the caller's `options.env` spread.
   *
   * A child therefore inherits the key no matter what the developer's shell
   * looks like. `options.env` is spread LAST, so assigning `''` here is what
   * actually clears it — `resolveMasterKey` treats an empty string as absent
   * (`envKey.length > 0`), and `isDevKeyAllowed()` treats an empty flag as
   * unset. Omitting these keys instead would let the ambient value through and
   * the test would pass everywhere while catching nothing.
   */
  const PRISTINE_ENV = {
    SOVRIUM_ENCRYPTION_KEY: '',
    SOVRIUM_ALLOW_DEV_KEY: '',
    SOVRIUM_ALLOW_INSECURE: '',
  } as const

  test(
    'CLI-ZEROCONF-001: sovrium --help succeeds with no encryption key configured',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A pristine environment — no encryption key, no dev-key opt-out.
      // This is what a new user has on first install: `sovrium --help` is the
      // first command they type, before they have configured anything.

      // WHEN: Help is requested
      const { stdout, stderr, exitCode } = await captureCliCommand('--help', [], {
        env: { ...PRISTINE_ENV },
      })

      // THEN: Help prints and the process exits 0 — the CLI never demands a
      // secret to describe itself. The stderr assertion pins the FAILURE MODE,
      // not just the exit code: a module-load throw from token-encrypt escapes
      // before index.ts installs its `runCommand().catch(...)` handler, so it
      // surfaces as a raw Bun stack trace rather than Sovrium's diagnostic.
      expect(stderr).not.toContain('SOVRIUM_ENCRYPTION_KEY is required')
      expect(exitCode).toBe(0)
      expect(stdout).toContain('Sovrium CLI')
    }
  )

  test(
    'CLI-ZEROCONF-002: sovrium --version succeeds with no encryption key configured',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A pristine environment (see PRISTINE_ENV)

      // WHEN: The version is requested
      const { stdout, stderr, exitCode } = await captureCliCommand('--version', [], {
        env: { ...PRISTINE_ENV },
      })

      // THEN: The version prints and the process exits 0
      expect(stderr).not.toContain('SOVRIUM_ENCRYPTION_KEY is required')
      expect(exitCode).toBe(0)
      expect(stdout.trim()).toMatch(/^\d+\.\d+\.\d+$/)
    }
  )

  test(
    'CLI-ZEROCONF-003: sovrium schema succeeds with no encryption key configured',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A pristine environment (see PRISTINE_ENV)

      // WHEN: The JSON Schema is printed to stdout
      const { stdout, stderr, exitCode } = await captureCliCommand('schema', [], {
        env: { ...PRISTINE_ENV },
      })

      // THEN: A JSON Schema document is emitted and the process exits 0.
      // `schema` reads no secrets and touches no database — needing an
      // encryption key to print a static document is never defensible.
      expect(stderr).not.toContain('SOVRIUM_ENCRYPTION_KEY is required')
      expect(exitCode).toBe(0)
      expect(JSON.parse(stdout)).toHaveProperty('$schema')
    }
  )

  test(
    'CLI-ZEROCONF-004: sovrium init --help succeeds with no encryption key configured',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A pristine environment (see PRISTINE_ENV)

      // WHEN: `init` is asked to describe itself. `--help` rather than a real
      // scaffold: what is under test is the CLI ENTRY POINT's import graph, which is
      // evaluated before any handler runs, so `--help` exercises it with no
      // filesystem side effects. A bare `sovrium init` would scaffold into the
      // worktree.
      const { stdout, stderr, exitCode } = await captureCliCommand('init', ['--help'], {
        env: { ...PRISTINE_ENV },
      })

      // THEN: The init help prints and the process exits 0
      expect(stderr).not.toContain('SOVRIUM_ENCRYPTION_KEY is required')
      expect(exitCode).toBe(0)
      expect(stdout).toContain('init')
    }
  )

  // ─── Zero-config `sovrium start` (CLI-ZEROCONF-005..009) ──────────────────

  test(
    'CLI-ZEROCONF-005: sovrium start boots with a completely empty environment',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)

      // GIVEN: A fresh project directory containing nothing but `app.yaml`,
      // and an environment carrying no encryption key, no auth secret, no
      // database URL and no NODE_ENV — a new user's very first `sovrium start`.
      const dir = await makeProjectDir()

      try {
        // WHEN: The server is started
        const { output, booted } = await startInDir(dir)

        // THEN: It comes up. The zero-config promise is that a fresh install runs,
        // without the operator inventing a secret first.
        expect(output).not.toContain('SOVRIUM_ENCRYPTION_KEY is required')
        expect(booted).toBe(true)
        expect(output).toMatch(/→ http:\/\/localhost:\d+/)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ZEROCONF-006: first boot provisions <dataDir>/encryption-key at mode 0600 and reports it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)

      // GIVEN: A fresh project directory with no key material anywhere
      const dir = await makeProjectDir()
      const keyFile = join(dir, '.sovrium', 'encryption-key')

      try {
        // WHEN: The server is started for the first time
        const { output, booted } = await startInDir(dir)
        expect(booted).toBe(true)

        // THEN: A real per-install secret was generated and persisted beside
        // the SQLite database it protects, readable only by its owner.
        const contents = await readFile(keyFile, 'utf-8')
        expect(contents.trim()).toMatch(/^[0-9a-f]{64}$/)
        expect(await permissionBits(keyFile)).toBe(0o600)

        // AND: The startup banner names the source, so an operator can tell a
        // generated secret from a supplied one without reading the filesystem.
        expect(output).toMatch(/Encryption key:.*generated at/i)
        expect(output).toContain('.sovrium/encryption-key')
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ZEROCONF-007: a second boot reuses the persisted key instead of regenerating it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)

      // GIVEN: A project directory that has already booted once
      const dir = await makeProjectDir()
      const keyFile = join(dir, '.sovrium', 'encryption-key')

      try {
        const first = await startInDir(dir)
        expect(first.booted).toBe(true)
        const firstKey = await readFile(keyFile, 'utf-8')
        // Positive control: the "generated" wording IS producible, so the
        // negative assertion below distinguishes "reused" from "no such line".
        expect(first.output).toMatch(/Encryption key:.*generated at/i)

        // WHEN: The same project is started again
        const second = await startInDir(dir)

        // THEN: The key is byte-for-byte the same — a regenerated key would
        // make every already-stored connection token permanently unreadable.
        expect(second.booted).toBe(true)
        expect(await readFile(keyFile, 'utf-8')).toBe(firstKey)

        // AND: The banner reports a READ, not a generation.
        expect(second.output).toMatch(/Encryption key:.*from .*\.sovrium\/encryption-key/i)
        expect(second.output).not.toMatch(/Encryption key:.*generated at/i)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ZEROCONF-008: an explicit SOVRIUM_ENCRYPTION_KEY wins over the key file',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)

      // GIVEN: A fresh project and an operator-supplied key
      const explicitKey = 'operator-supplied-root-secret-for-precedence-spec'
      const noFileDir = await makeProjectDir()

      try {
        // WHEN: The server starts with the key in the environment
        const supplied = await startInDir(noFileDir, { SOVRIUM_ENCRYPTION_KEY: explicitKey })

        // THEN: The env var is used and NOTHING is written to disk — an
        // operator who manages the secret externally must not silently acquire
        // a second copy of it in their data directory.
        expect(supplied.booted).toBe(true)
        expect(supplied.output).toMatch(/Encryption key:.*from SOVRIUM_ENCRYPTION_KEY/i)
        await expect(stat(join(noFileDir, '.sovrium', 'encryption-key'))).rejects.toThrow()
      } finally {
        await rm(noFileDir, { recursive: true, force: true })
      }

      // GIVEN: A project that ALREADY has a persisted key file, and an
      // environment supplying a DIFFERENT key. This is the shape that matters
      // on a host mid-migration, where both sources exist at once.
      const bothDir = await makeProjectDir()
      const persisted = 'aa'.repeat(32)

      try {
        const { mkdir } = await import('node:fs/promises')
        await mkdir(join(bothDir, '.sovrium'), { recursive: true })
        await writeFile(join(bothDir, '.sovrium', 'encryption-key'), `${persisted}\n`, {
          mode: 0o600,
        })

        // WHEN: The server starts with the env var set to a different value
        const both = await startInDir(bothDir, { SOVRIUM_ENCRYPTION_KEY: explicitKey })

        // THEN: The env var still wins and the file is left untouched — the
        // file is a fallback, never an override, and never rewritten behind
        // the operator's back.
        expect(both.booted).toBe(true)
        expect(both.output).toMatch(/Encryption key:.*from SOVRIUM_ENCRYPTION_KEY/i)
        expect(await readFile(join(bothDir, '.sovrium', 'encryption-key'), 'utf-8')).toBe(
          `${persisted}\n`
        )
      } finally {
        await rm(bothDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ZEROCONF-009: an unwritable data directory fails loud with an actionable message',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)

      // GIVEN: A data directory that cannot be created because its parent is a
      // regular file. `chmod`-based approaches are not used here: a CI job
      // running as root would sail straight through them and the spec would
      // pass while asserting nothing. `ENOTDIR` binds for every user.
      const dir = await makeProjectDir()
      const blockedParent = join(dir, 'not-a-directory')
      await writeFile(blockedParent, 'this is a file, not a directory\n', 'utf-8')
      const blockedDataDir = join(blockedParent, 'data')

      try {
        // AND: Every OTHER artifact that normally lives under the data dir is
        // pointed somewhere writable, so the only thing that can fail is the
        // key file itself. Without this the spec would happily pass on a
        // database error and prove nothing about the root secret.
        //
        // WHEN: The server is started against that unwritable data directory
        const { output, exitCode, booted } = await startInDir(dir, {
          SOVRIUM_DATA_DIR: blockedDataDir,
          DATABASE_URL: `file:${join(dir, 'db.sqlite')}`,
          SOVRIUM_LOCK_DIR: join(dir, 'lock'),
          STORAGE_LOCAL_DIRECTORY: join(dir, 'storage'),
        })

        // THEN: Boot is refused loudly rather than falling back to a public
        // constant or an in-memory key that dies with the process.
        expect(booted).toBe(false)
        expect(exitCode).not.toBe(0)

        // AND: The message is actionable — it names the path it could not write and
        // the env var that removes the need to write anything.
        expect(output).toContain(blockedDataDir)
        expect(output).toMatch(/encryption key/i)
        expect(output).toMatch(/writ/i)
        expect(output).toContain('SOVRIUM_ENCRYPTION_KEY')

        // AND: It does NOT offer a dev-key escape hatch.
        expect(output).not.toContain('SOVRIUM_ALLOW_DEV_KEY')
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  // ─── @regression test (consolidates all @spec behaviors) ──────────────────

  test(
    'CLI-HELP-COMMAND-REGRESSION: full help & version command workflow',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      await test.step('CLI-HELP-001: sovrium --help shows help and exits 0', async () => {
        const { stdout, exitCode } = await captureCliCommand('--help')
        expect(exitCode).toBe(0)
        expect(stdout).toContain('Sovrium CLI')
      })

      await test.step('CLI-HELP-002: sovrium -h shows help and exits 0', async () => {
        const { stdout, exitCode } = await captureCliCommand('-h')
        expect(exitCode).toBe(0)
        expect(stdout).toContain('Sovrium CLI')
      })

      await test.step('CLI-HELP-003: sovrium help shows help and exits 0', async () => {
        const { stdout, exitCode } = await captureCliCommand('help')
        expect(exitCode).toBe(0)
        expect(stdout).toContain('Sovrium CLI')
      })

      await test.step('CLI-HELP-004: help lists all commands grouped by purpose', async () => {
        const { stdout } = await captureCliCommand('--help')
        expect(stdout).toContain('Run:')
        expect(stdout).toContain('Project:')
        expect(stdout).toContain('Operate:')
        expect(stdout).toContain('start')
        expect(stdout).toContain('sovrium dev')
        expect(stdout).toContain('build')
        expect(stdout).toContain('schema')
        expect(stdout).toContain('validate')
        expect(stdout).toContain('stop')
        expect(stdout).toContain('restart')
        expect(stdout).toContain('reload')
        expect(stdout).toContain('admin create')
        expect(stdout).toContain('secret generate')
        expect(stdout).toContain('--version')
      })

      await test.step('CLI-HELP-007: help documents the essential environment variables', async () => {
        const { stdout } = await captureCliCommand('--help')
        expect(stdout).toContain('Environment variables')
        expect(stdout).toContain('DATABASE_URL')
        expect(stdout).toContain('AUTH_SECRET')
        expect(stdout).toContain('AI_PROVIDER')
        expect(stdout).toContain('STORAGE_PROVIDER')
        expect(stdout).toContain('ECO_*')
        expect(stdout).toContain('.env.example')
      })

      await test.step('CLI-HELP-005: help lists all options (--watch, --output)', async () => {
        const { stdout } = await captureCliCommand('--help')
        expect(stdout).toContain('Options:')
        expect(stdout).toContain('--version')
        expect(stdout).toContain('-v')
        expect(stdout).toContain('--watch')
        expect(stdout).toContain('-w')
        expect(stdout).toContain('--output')
      })

      await test.step('CLI-HELP-006: help includes usage examples', async () => {
        const { stdout } = await captureCliCommand('--help')
        expect(stdout).toContain('Examples:')
        expect(stdout).toContain('sovrium start')
      })

      const pkg = JSON.parse(await readFile('package.json', 'utf-8'))
      const expectedVersion = pkg.version

      await test.step('CLI-VERSION-001: --version flag prints version and exits 0', async () => {
        const { stdout, exitCode } = await captureCliCommand('--version')
        expect(exitCode).toBe(0)
        expect(stdout.trim()).toMatch(/^\d+\.\d+\.\d+$/)
      })

      await test.step('CLI-VERSION-002: -v shorthand prints version and exits 0', async () => {
        const { stdout, exitCode } = await captureCliCommand('-v')
        expect(exitCode).toBe(0)
        expect(stdout.trim()).toMatch(/^\d+\.\d+\.\d+$/)
      })

      await test.step('CLI-VERSION-003: version subcommand prints version and exits 0', async () => {
        const { stdout, exitCode } = await captureCliCommand('version')
        expect(exitCode).toBe(0)
        expect(stdout.trim()).toMatch(/^\d+\.\d+\.\d+$/)
      })

      await test.step('CLI-VERSION-004: all methods output the same package.json version', async () => {
        const flag = await captureCliCommand('--version')
        const short = await captureCliCommand('-v')
        const sub = await captureCliCommand('version')

        expect(flag.stdout.trim()).toBe(expectedVersion)
        expect(short.stdout.trim()).toBe(expectedVersion)
        expect(sub.stdout.trim()).toBe(expectedVersion)
      })

      {
        const { pristine } =
          await test.step('CLI-HELP-COMMAND-REGRESSION-2: the CLI entry point loads with no secrets configured', async () => {
            const pristine = { env: { ...PRISTINE_ENV } }

            return { pristine }
          })

        await test.step('CLI-ZEROCONF-001: --help succeeds with no encryption key', async () => {
          const { stdout, stderr, exitCode } = await captureCliCommand('--help', [], pristine)
          expect(stderr).not.toContain('SOVRIUM_ENCRYPTION_KEY is required')
          expect(exitCode).toBe(0)
          expect(stdout).toContain('Sovrium CLI')
        })

        await test.step('CLI-ZEROCONF-002: --version succeeds with no encryption key', async () => {
          const { stdout, stderr, exitCode } = await captureCliCommand('--version', [], pristine)
          expect(stderr).not.toContain('SOVRIUM_ENCRYPTION_KEY is required')
          expect(exitCode).toBe(0)
          expect(stdout.trim()).toMatch(/^\d+\.\d+\.\d+$/)
        })

        await test.step('CLI-ZEROCONF-003: schema succeeds with no encryption key', async () => {
          const { stdout, stderr, exitCode } = await captureCliCommand('schema', [], pristine)
          expect(stderr).not.toContain('SOVRIUM_ENCRYPTION_KEY is required')
          expect(exitCode).toBe(0)
          expect(JSON.parse(stdout)).toHaveProperty('$schema')
        })

        await test.step('CLI-ZEROCONF-004: init --help succeeds with no encryption key', async () => {
          const { stdout, stderr, exitCode } = await captureCliCommand('init', ['--help'], pristine)
          expect(stderr).not.toContain('SOVRIUM_ENCRYPTION_KEY is required')
          expect(exitCode).toBe(0)
          expect(stdout).toContain('init')
        })
      }

      {
        const { dir, keyFile } =
          await test.step('CLI-HELP-COMMAND-REGRESSION-3: a keyless install boots and provisions its own root secret', async () => {
            const dir = await makeProjectDir()
            const keyFile = join(dir, '.sovrium', 'encryption-key')

            return { dir, keyFile }
          })

        try {
          const first = await startInDir(dir)

          await test.step('CLI-ZEROCONF-005: start boots with a completely empty environment', async () => {
            expect(first.output).not.toContain('SOVRIUM_ENCRYPTION_KEY is required')
            expect(first.booted).toBe(true)
            expect(first.output).toMatch(/→ http:\/\/localhost:\d+/)
          })

          await test.step('CLI-ZEROCONF-006: first boot writes the key at mode 0600 and reports it', async () => {
            expect((await readFile(keyFile, 'utf-8')).trim()).toMatch(/^[0-9a-f]{64}$/)
            expect(await permissionBits(keyFile)).toBe(0o600)
            expect(first.output).toMatch(/Encryption key:.*generated at/i)
            expect(first.output).toContain('.sovrium/encryption-key')
          })

          await test.step('CLI-ZEROCONF-007: a second boot reuses the persisted key', async () => {
            const firstKey = await readFile(keyFile, 'utf-8')
            const second = await startInDir(dir)
            expect(second.booted).toBe(true)
            expect(await readFile(keyFile, 'utf-8')).toBe(firstKey)
            expect(second.output).not.toMatch(/Encryption key:.*generated at/i)
          })
        } finally {
          await rm(dir, { recursive: true, force: true })
        }

        await test.step('CLI-ZEROCONF-008: an explicit key wins over the key file', async () => {
          const suppliedDir = await makeProjectDir()
          try {
            const supplied = await startInDir(suppliedDir, {
              SOVRIUM_ENCRYPTION_KEY: 'operator-supplied-root-secret-for-precedence-regression',
            })
            expect(supplied.booted).toBe(true)
            expect(supplied.output).toMatch(/Encryption key:.*from SOVRIUM_ENCRYPTION_KEY/i)
            await expect(stat(join(suppliedDir, '.sovrium', 'encryption-key'))).rejects.toThrow()
          } finally {
            await rm(suppliedDir, { recursive: true, force: true })
          }
        })

        await test.step('CLI-ZEROCONF-009: an unwritable data dir fails loud and actionable', async () => {
          const blockedDir = await makeProjectDir()
          const blockedParent = join(blockedDir, 'not-a-directory')
          await writeFile(blockedParent, 'this is a file, not a directory\n', 'utf-8')
          const blockedDataDir = join(blockedParent, 'data')
          try {
            const { output, exitCode } = await startInDir(blockedDir, {
              SOVRIUM_DATA_DIR: blockedDataDir,
              DATABASE_URL: `file:${join(blockedDir, 'db.sqlite')}`,
              SOVRIUM_LOCK_DIR: join(blockedDir, 'lock'),
              STORAGE_LOCAL_DIRECTORY: join(blockedDir, 'storage'),
            })
            expect(exitCode).not.toBe(0)
            expect(output).toContain(blockedDataDir)
            expect(output).toContain('SOVRIUM_ENCRYPTION_KEY')
            expect(output).not.toContain('SOVRIUM_ALLOW_DEV_KEY')
          } finally {
            await rm(blockedDir, { recursive: true, force: true })
          }
        })
      }
    }
  )
})
