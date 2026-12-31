/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { Database } from 'bun:sqlite'
import { captureCliCommand, startCliWithConfigFile } from '@/specs/fixtures/cli'
import { childBaseEnv } from '@/specs/fixtures/inprocess-env'
import { sovriumArgv } from '@/specs/fixtures/spawn-sovrium'

/**
 * E2E Tests for CLI Admin Create Command
 *
 * Source: docs/user-stories/as-developer/cli/commands/admin.md
 *
 * Each admin-create scenario runs against an isolated temporary SQLite data
 * directory so concurrent runs never share a database. The interactive
 * password prompt is intentionally NOT exercised here — every scenario uses
 * the `--password` flag (the scriptable path).
 */

const AUTH_CONFIG = [
  'name: admin-spec',
  'auth:',
  '  strategies:',
  '    - type: emailAndPassword',
  '',
].join('\n')
const NO_AUTH_CONFIG = ['name: admin-spec-noauth', 'description: no auth here', ''].join('\n')

const STRONG_PASSWORD = 'supersecret123'

/**
 * Scaffold an isolated workspace: a config file + a dedicated SQLite data dir.
 * Returns the config path and the env needed to run `admin create` against it.
 */
const makeWorkspace = async (
  configBody: string
): Promise<{
  readonly dir: string
  readonly configPath: string
  readonly env: Record<string, string>
}> => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-admin-'))
  const configPath = join(dir, 'app.yaml')
  await writeFile(configPath, configBody, 'utf-8')
  return {
    dir,
    configPath,
    env: {
      SOVRIUM_DATA_DIR: join(dir, '.sovrium'),
      AUTH_SECRET: 'spec-auth-secret-at-least-16-chars',
    },
  }
}

/**
 * The stored display name and role of the account `email`, read from the
 * workspace's SQLite database — what the console's users page shows. `undefined`
 * when no such account exists.
 */
const storedAdmin = (
  env: Readonly<Record<string, string>>,
  email: string
): { readonly name: string; readonly role: string } | undefined => {
  const db = new Database(join(env['SOVRIUM_DATA_DIR'] ?? '', 'database.db'), { readonly: true })
  try {
    const row = db
      .query<{ name: string; role: string }, [string]>(
        'SELECT name, role FROM auth_user WHERE email = ?'
      )
      .get(email)
    return row === null ? undefined : { name: row.name, role: row.role }
  } finally {
    db.close()
  }
}

/**
 * Sign in on a CLI-started server and return the status and the session
 * cookie. The auth fixtures only reach servers they start themselves, and the
 * point here is the database `admin` wrote, so the server is `sovrium start`.
 */
const signIn = async (
  origin: string,
  email: string,
  password: string
): Promise<{ readonly status: number; readonly cookie: string }> => {
  const response = await fetch(`${origin}/api/auth/sign-in/email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ email, password }),
  })
  const cookie = response.headers
    .getSetCookie()
    .map((line) => line.split(';')[0])
    .join('; ')
  return { status: response.status, cookie }
}

/** The account a session cookie belongs to, or `undefined` once it is revoked. */
const sessionEmail = async (origin: string, cookie: string): Promise<string | undefined> => {
  const response = await fetch(`${origin}/api/auth/get-session`, { headers: { Cookie: cookie } })
  const body = (await response.json().catch(() => null)) as {
    readonly user?: { readonly email?: string }
  } | null
  return body?.user?.email
}

/**
 * `sovrium admin <args>` with `input` written to its standard input, then
 * closed — what a script or a parent process does to hand over a secret
 * without putting it on a command line, where any user of the machine can
 * read it in the process list. `captureCliCommand` writes nothing to stdin,
 * so this spawns the CLI the way it does, plus the input.
 */
const runAdminWithInput = (
  args: readonly string[],
  input: string,
  env: Readonly<Record<string, string>>
): Promise<{ readonly exitCode: number | null; readonly output: string }> =>
  new Promise((resolve) => {
    const child = spawn(...sovriumArgv(['admin', ...args]), {
      env: { ...childBaseEnv(), ...env },
      stdio: 'pipe',
    })
    const chunks: string[] = []
    child.stdout.on('data', (data: Buffer) => chunks.push(data.toString()))
    child.stderr.on('data', (data: Buffer) => chunks.push(data.toString()))
    const timer = setTimeout(() => child.kill('SIGKILL'), 60_000)
    child.once('exit', (code) => {
      clearTimeout(timer)
      resolve({ exitCode: code, output: chunks.join('') })
    })
    child.stdin.end(input)
  })

/** The one JSON line of a `reset-password` stdout. */
const resetOutputOf = (stdout: string): { readonly email: string; readonly password: string } => {
  const line = stdout
    .split('\n')
    .map((text) => text.trim())
    .find((text) => text.startsWith('{'))
  expect(line, `no JSON line in:\n${stdout}`).toBeDefined()
  return JSON.parse(line ?? '{}') as { readonly email: string; readonly password: string }
}

test.describe('US-CLI-COMMANDS-ADMIN: Create an admin user from the CLI', () => {
  // ─── @spec tests ──────────────────────────────────────────────────────────

  test(
    'CLI-ADMIN-CREATE-001: creates an admin and exits 0',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(60_000)
      // GIVEN: an app with auth configured and an isolated SQLite data dir
      const ws = await makeWorkspace(AUTH_CONFIG)
      try {
        // WHEN: admin create runs with a valid email + --password
        const { stdout, exitCode } = await captureCliCommand(
          'admin',
          ['create', 'founder@example.com', ws.configPath, '--password', STRONG_PASSWORD],
          { env: ws.env }
        )

        // THEN: it reports success and exits 0
        expect(exitCode).toBe(0)
        expect(stdout).toMatch(/Created admin user founder@example\.com/)
      } finally {
        await rm(ws.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ADMIN-CREATE-002: re-running for the same email is idempotent',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: an app with auth configured and an admin already created
      const ws = await makeWorkspace(AUTH_CONFIG)
      try {
        const first = await captureCliCommand(
          'admin',
          ['create', 'founder@example.com', ws.configPath, '--password', STRONG_PASSWORD],
          { env: ws.env }
        )
        expect(first.exitCode).toBe(0)

        // WHEN: the same email is created again
        const second = await captureCliCommand(
          'admin',
          ['create', 'founder@example.com', ws.configPath, '--password', STRONG_PASSWORD],
          { env: ws.env }
        )

        // THEN: it exits 0 and reports no changes (idempotent)
        expect(second.exitCode).toBe(0)
        expect(second.stdout).toMatch(/already exists/)
      } finally {
        await rm(ws.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ADMIN-CREATE-003: rejects an invalid email with exit 1',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(60_000)
      // GIVEN: an app with auth configured and an isolated SQLite data dir
      const ws = await makeWorkspace(AUTH_CONFIG)
      try {
        // WHEN: the email is malformed
        const { stderr, exitCode } = await captureCliCommand(
          'admin',
          ['create', 'not-an-email', ws.configPath, '--password', STRONG_PASSWORD],
          { env: ws.env }
        )

        // THEN: it exits 1 with a clear message
        expect(exitCode).toBe(1)
        expect(stderr).toMatch(/[Ii]nvalid email/)
      } finally {
        await rm(ws.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ADMIN-CREATE-004: rejects a password shorter than 8 characters',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(60_000)
      // GIVEN: an app with auth configured and an isolated SQLite data dir
      const ws = await makeWorkspace(AUTH_CONFIG)
      try {
        // WHEN: the password is too short
        const { stderr, exitCode } = await captureCliCommand(
          'admin',
          ['create', 'founder@example.com', ws.configPath, '--password', 'short'],
          { env: ws.env }
        )

        // THEN: it exits 1 with a password-strength message
        expect(exitCode).toBe(1)
        expect(stderr).toMatch(/at least 8 characters/)
      } finally {
        await rm(ws.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ADMIN-CREATE-005: errors when the app has no auth configured',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(60_000)
      // GIVEN: an app whose config has no `auth:` block
      const ws = await makeWorkspace(NO_AUTH_CONFIG)
      try {
        // WHEN: admin create targets that app
        const { stderr, exitCode } = await captureCliCommand(
          'admin',
          ['create', 'founder@example.com', ws.configPath, '--password', STRONG_PASSWORD],
          { env: ws.env }
        )

        // THEN: it exits 1 and explains auth must be configured
        expect(exitCode).toBe(1)
        expect(stderr).toMatch(/[Aa]uth is not configured/)
      } finally {
        await rm(ws.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ADMIN-CREATE-006: errors when no email is given',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the CLI binary is available

      // WHEN: no email argument is supplied
      const { stderr, exitCode } = await captureCliCommand('admin', ['create'])

      // THEN: it exits 1 and shows usage
      expect(exitCode).toBe(1)
      expect(stderr).toMatch(/email/i)
    }
  )

  test(
    'CLI-ADMIN-CREATE-007: errors on an unknown admin subcommand',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the CLI binary is available

      // WHEN: an unknown admin verb is used
      const { stderr, exitCode } = await captureCliCommand('admin', ['frobnicate'])

      // THEN: it exits 1 and shows usage
      expect(exitCode).toBe(1)
      expect(stderr).toContain('admin create')
    }
  )

  test(
    'CLI-ADMIN-CREATE-008: --name gives the new admin its display name, and the help lists the option',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(60_000)
      // GIVEN: an app with auth configured, and AUTH_ADMIN_NAME set to another
      //        name (the flag must win over it)
      const ws = await makeWorkspace(AUTH_CONFIG)
      try {
        // WHEN: the operator creates the admin with --name
        const created = await captureCliCommand(
          'admin',
          [
            'create',
            'ines@atelier-moreau.example',
            ws.configPath,
            '--password',
            STRONG_PASSWORD,
            '--name',
            'Ines Moreau',
          ],
          { env: { ...ws.env, AUTH_ADMIN_NAME: 'Operations' } }
        )

        // THEN: it succeeds and the account carries the name the flag gave
        expect(created.exitCode, created.stderr).toBe(0)
        expect(storedAdmin(ws.env, 'ines@atelier-moreau.example')).toEqual({
          name: 'Ines Moreau',
          role: 'admin',
        })

        // AND: the command's help names the option
        const help = await captureCliCommand('admin', ['--help'])
        expect(`${help.stdout}\n${help.stderr}`).toContain('--name')
      } finally {
        await rm(ws.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ADMIN-CREATE-009: without --name the admin is named after AUTH_ADMIN_NAME, else Administrator',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: an app with auth configured
      const ws = await makeWorkspace(AUTH_CONFIG)
      try {
        // WHEN: one admin is created with AUTH_ADMIN_NAME set, and another with
        //       neither the flag nor the variable
        const fromEnv = await captureCliCommand(
          'admin',
          ['create', 'ops@atelier-moreau.example', ws.configPath, '--password', STRONG_PASSWORD],
          { env: { ...ws.env, AUTH_ADMIN_NAME: 'Operations' } }
        )
        const bare = await captureCliCommand(
          'admin',
          ['create', 'root@atelier-moreau.example', ws.configPath, '--password', STRONG_PASSWORD],
          { env: ws.env }
        )

        // THEN: the first is named like the first-start bootstrap would name it
        expect(fromEnv.exitCode, fromEnv.stderr).toBe(0)
        expect(storedAdmin(ws.env, 'ops@atelier-moreau.example')?.name).toBe('Operations')

        // AND: the second keeps today's default
        expect(bare.exitCode, bare.stderr).toBe(0)
        expect(storedAdmin(ws.env, 'root@atelier-moreau.example')?.name).toBe('Administrator')
      } finally {
        await rm(ws.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ADMIN-CREATE-010: a blank --name is refused with exit 1 and creates no account',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: an app with auth configured
      const ws = await makeWorkspace(AUTH_CONFIG)
      try {
        // WHEN: --name is given nothing but spaces
        const refused = await captureCliCommand(
          'admin',
          [
            'create',
            'founder@example.com',
            ws.configPath,
            '--password',
            STRONG_PASSWORD,
            '--name',
            '   ',
          ],
          { env: ws.env }
        )

        // THEN: it exits 1 and the message names the option
        expect(refused.exitCode).toBe(1)
        expect(refused.stderr).toContain('--name')

        // AND: no account was created — the same address is created afresh
        const retry = await captureCliCommand(
          'admin',
          ['create', 'founder@example.com', ws.configPath, '--password', STRONG_PASSWORD],
          { env: ws.env }
        )
        expect(retry.exitCode, retry.stderr).toBe(0)
        expect(retry.stdout).toMatch(/Created admin user founder@example\.com/)
      } finally {
        await rm(ws.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ADMIN-CREATE-011: --password-stdin reads the password from standard input, so it never appears on the command line, and the admin signs in with it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: an app with auth configured, and a password a script holds
      const ws = await makeWorkspace(AUTH_CONFIG)
      const piped = 'Lantern-Orchard-9031'
      try {
        // WHEN: admin create runs with --password-stdin and the password on stdin,
        // followed by the newline `echo` adds
        const created = await runAdminWithInput(
          ['create', 'founder@example.com', ws.configPath, '--password-stdin'],
          `${piped}\n`,
          ws.env
        )

        // THEN: it creates the admin, and never echoes the password back
        expect(created.exitCode, created.output).toBe(0)
        expect(created.output).toMatch(/Created admin user founder@example\.com/)
        expect(created.output).not.toContain(piped)

        // THEN: the app signs the admin in with exactly that password, newline excluded
        const server = await startCliWithConfigFile(ws.configPath, {
          port: 0,
          dataDir: ws.env['SOVRIUM_DATA_DIR'],
          env: ws.env,
        })
        try {
          expect((await signIn(server.url, 'founder@example.com', piped)).status).toBe(200)
        } finally {
          await server.cleanup()
        }

        // WHEN: --password-stdin gets an empty standard input
        const empty = await runAdminWithInput(
          ['create', 'second@example.com', ws.configPath, '--password-stdin'],
          '',
          ws.env
        )

        // THEN: it is refused with exit 1 naming the option, and no account is created
        expect(empty.exitCode).toBe(1)
        expect(empty.output).toContain('--password-stdin')
        expect(storedAdmin(ws.env, 'second@example.com')).toBeUndefined()

        // WHEN: both --password and --password-stdin are given
        const both = await runAdminWithInput(
          [
            'create',
            'third@example.com',
            ws.configPath,
            '--password',
            STRONG_PASSWORD,
            '--password-stdin',
          ],
          `${piped}\n`,
          ws.env
        )

        // THEN: it is refused with exit 1 naming both, and no account is created
        expect(both.exitCode).toBe(1)
        expect(both.output).toContain('--password-stdin')
        expect(both.output).toContain('--password')
        expect(storedAdmin(ws.env, 'third@example.com')).toBeUndefined()
      } finally {
        await rm(ws.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ADMIN-RESET-PASSWORD-001: admin reset-password sets a new random password printed once as JSON, the old one no longer signs in, the new one does, and the sessions of that account alone are revoked',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)
      // GIVEN: the admin of an imported starter, signed in on a laptop with a
      // password they have since lost
      const ws = await makeWorkspace(AUTH_CONFIG)
      const lost = 'atelier-lost-pw-2026'
      try {
        const created = await captureCliCommand(
          'admin',
          ['create', 'admin@localhost.sovrium', ws.configPath, '--password', lost],
          { env: ws.env }
        )
        expect(created.exitCode, created.stderr).toBe(0)
        // AND: a colleague signed in on their own machine
        const colleague = await captureCliCommand(
          'admin',
          ['create', 'ines@atelier-moreau.example', ws.configPath, '--password', STRONG_PASSWORD],
          { env: ws.env }
        )
        expect(colleague.exitCode, colleague.stderr).toBe(0)
        const before = await startCliWithConfigFile(ws.configPath, {
          port: 0,
          dataDir: ws.env['SOVRIUM_DATA_DIR'],
          env: ws.env,
        })
        const [laptop, colleagueSession] = await Promise.all([
          signIn(before.url, 'admin@localhost.sovrium', lost),
          signIn(before.url, 'ines@atelier-moreau.example', STRONG_PASSWORD),
        ]).finally(() => before.cleanup())
        expect(laptop.status).toBe(200)
        expect(colleagueSession.status).toBe(200)

        // WHEN: they reset the password from the CLI
        const reset = await captureCliCommand(
          'admin',
          ['reset-password', 'admin@localhost.sovrium', ws.configPath],
          { env: ws.env }
        )

        // THEN: it prints the new password once, as JSON, and exits 0
        expect(reset.exitCode, reset.stderr).toBe(0)
        const output = resetOutputOf(reset.stdout)
        expect(output.email).toBe('admin@localhost.sovrium')
        expect(output.password.length).toBeGreaterThanOrEqual(16)
        expect(output.password).not.toBe(lost)
        expect(`${reset.stdout}\n${reset.stderr}`.split(output.password)).toHaveLength(2)

        // AND: the app now refuses the lost password, accepts the new one, and
        // the laptop's session is signed out
        const after = await startCliWithConfigFile(ws.configPath, {
          port: 0,
          dataDir: ws.env['SOVRIUM_DATA_DIR'],
          env: ws.env,
        })
        try {
          expect((await signIn(after.url, 'admin@localhost.sovrium', lost)).status).not.toBe(200)
          expect((await signIn(after.url, 'admin@localhost.sovrium', output.password)).status).toBe(
            200
          )
          expect(await sessionEmail(after.url, laptop.cookie)).toBeUndefined()
          // AND: only that account's sessions were revoked: the colleague stays signed in
          expect(await sessionEmail(after.url, colleagueSession.cookie)).toBe(
            'ines@atelier-moreau.example'
          )
        } finally {
          await after.cleanup()
        }
      } finally {
        await rm(ws.dir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-ADMIN-RESET-PASSWORD-002: admin reset-password for an email with no account exits 1 naming the email, prints no password and creates no account',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: a project whose only account is the founder's
      const ws = await makeWorkspace(AUTH_CONFIG)
      try {
        const created = await captureCliCommand(
          'admin',
          ['create', 'founder@example.com', ws.configPath, '--password', STRONG_PASSWORD],
          { env: ws.env }
        )
        expect(created.exitCode, created.stderr).toBe(0)

        // WHEN: a reset names an address with no account (a typo)
        const reset = await captureCliCommand(
          'admin',
          ['reset-password', 'fuonder@example.com', ws.configPath],
          { env: ws.env }
        )

        // THEN: it exits 1, naming the address, and prints no password
        expect(reset.exitCode).toBe(1)
        expect(reset.stderr).toContain('fuonder@example.com')
        expect(reset.stdout).not.toContain('"password"')

        // AND: no account is created for it, and the founder's is untouched
        expect(storedAdmin(ws.env, 'fuonder@example.com')).toBeUndefined()
        expect(storedAdmin(ws.env, 'founder@example.com')?.role).toBe('admin')
      } finally {
        await rm(ws.dir, { recursive: true, force: true })
      }
    }
  )

  // ─── @regression test (consolidates all @spec behaviors) ──────────────────

  test(
    'CLI-ADMIN-CREATE-REGRESSION: full admin-create workflow',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      test.setTimeout(240_000)

      await test.step('CLI-ADMIN-CREATE-001: create an admin and exit 0', async () => {
        const ws = await makeWorkspace(AUTH_CONFIG)
        try {
          const { stdout, exitCode } = await captureCliCommand(
            'admin',
            ['create', 'founder@example.com', ws.configPath, '--password', STRONG_PASSWORD],
            { env: ws.env }
          )
          expect(exitCode).toBe(0)
          expect(stdout).toMatch(/Created admin user founder@example\.com/)
        } finally {
          await rm(ws.dir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-ADMIN-CREATE-002: idempotent re-run for the same email', async () => {
        const ws = await makeWorkspace(AUTH_CONFIG)
        try {
          const first = await captureCliCommand(
            'admin',
            ['create', 'founder@example.com', ws.configPath, '--password', STRONG_PASSWORD],
            { env: ws.env }
          )
          expect(first.exitCode).toBe(0)

          const second = await captureCliCommand(
            'admin',
            ['create', 'founder@example.com', ws.configPath, '--password', STRONG_PASSWORD],
            { env: ws.env }
          )
          expect(second.exitCode).toBe(0)
          expect(second.stdout).toMatch(/already exists/)
        } finally {
          await rm(ws.dir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-ADMIN-CREATE-003: invalid email exits 1', async () => {
        const ws = await makeWorkspace(AUTH_CONFIG)
        try {
          const { stderr, exitCode } = await captureCliCommand(
            'admin',
            ['create', 'not-an-email', ws.configPath, '--password', STRONG_PASSWORD],
            { env: ws.env }
          )
          expect(exitCode).toBe(1)
          expect(stderr).toMatch(/[Ii]nvalid email/)
        } finally {
          await rm(ws.dir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-ADMIN-CREATE-004: weak password exits 1', async () => {
        const ws = await makeWorkspace(AUTH_CONFIG)
        try {
          const { stderr, exitCode } = await captureCliCommand(
            'admin',
            ['create', 'founder@example.com', ws.configPath, '--password', 'short'],
            { env: ws.env }
          )
          expect(exitCode).toBe(1)
          expect(stderr).toMatch(/at least 8 characters/)
        } finally {
          await rm(ws.dir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-ADMIN-CREATE-005: no auth configured exits 1', async () => {
        const ws = await makeWorkspace(NO_AUTH_CONFIG)
        try {
          const { stderr, exitCode } = await captureCliCommand(
            'admin',
            ['create', 'founder@example.com', ws.configPath, '--password', STRONG_PASSWORD],
            { env: ws.env }
          )
          expect(exitCode).toBe(1)
          expect(stderr).toMatch(/[Aa]uth is not configured/)
        } finally {
          await rm(ws.dir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-ADMIN-CREATE-006: missing email exits 1', async () => {
        const { stderr, exitCode } = await captureCliCommand('admin', ['create'])
        expect(exitCode).toBe(1)
        expect(stderr).toMatch(/email/i)
      })

      await test.step('CLI-ADMIN-CREATE-007: unknown subcommand exits 1', async () => {
        const { stderr, exitCode } = await captureCliCommand('admin', ['frobnicate'])
        expect(exitCode).toBe(1)
        expect(stderr).toContain('admin create')
      })

      const named = await makeWorkspace(AUTH_CONFIG)
      try {
        await test.step('CLI-ADMIN-CREATE-008: --name names the admin over AUTH_ADMIN_NAME, and the help lists it', async () => {
          const created = await captureCliCommand(
            'admin',
            [
              'create',
              'ines@atelier-moreau.example',
              named.configPath,
              '--password',
              STRONG_PASSWORD,
              '--name',
              'Ines Moreau',
            ],
            { env: { ...named.env, AUTH_ADMIN_NAME: 'Operations' } }
          )
          expect(created.exitCode, created.stderr).toBe(0)
          expect(storedAdmin(named.env, 'ines@atelier-moreau.example')).toEqual({
            name: 'Ines Moreau',
            role: 'admin',
          })
          const help = await captureCliCommand('admin', ['--help'])
          expect(`${help.stdout}\n${help.stderr}`).toContain('--name')
        })

        await test.step('CLI-ADMIN-CREATE-009: without --name, AUTH_ADMIN_NAME, else Administrator', async () => {
          const fromEnv = await captureCliCommand(
            'admin',
            [
              'create',
              'ops@atelier-moreau.example',
              named.configPath,
              '--password',
              STRONG_PASSWORD,
            ],
            { env: { ...named.env, AUTH_ADMIN_NAME: 'Operations' } }
          )
          expect(fromEnv.exitCode, fromEnv.stderr).toBe(0)
          expect(storedAdmin(named.env, 'ops@atelier-moreau.example')?.name).toBe('Operations')
          const bare = await captureCliCommand(
            'admin',
            [
              'create',
              'root@atelier-moreau.example',
              named.configPath,
              '--password',
              STRONG_PASSWORD,
            ],
            { env: named.env }
          )
          expect(bare.exitCode, bare.stderr).toBe(0)
          expect(storedAdmin(named.env, 'root@atelier-moreau.example')?.name).toBe('Administrator')
        })

        await test.step('CLI-ADMIN-CREATE-010: a blank --name exits 1 and creates no account', async () => {
          const refused = await captureCliCommand(
            'admin',
            [
              'create',
              'blank@atelier-moreau.example',
              named.configPath,
              '--password',
              STRONG_PASSWORD,
              '--name',
              '   ',
            ],
            { env: named.env }
          )
          expect(refused.exitCode).toBe(1)
          expect(refused.stderr).toContain('--name')
          expect(storedAdmin(named.env, 'blank@atelier-moreau.example')).toBeUndefined()
        })
      } finally {
        await rm(named.dir, { recursive: true, force: true })
      }

      await test.step('CLI-ADMIN-CREATE-011: --password-stdin creates the admin from standard input, refuses an empty input and a second password option', async () => {
        const ws = await makeWorkspace(AUTH_CONFIG)
        const piped = 'Lantern-Orchard-9031'
        try {
          const created = await runAdminWithInput(
            ['create', 'founder@example.com', ws.configPath, '--password-stdin'],
            `${piped}\n`,
            ws.env
          )
          expect(created.exitCode, created.output).toBe(0)
          expect(created.output).not.toContain(piped)
          const server = await startCliWithConfigFile(ws.configPath, {
            port: 0,
            dataDir: ws.env['SOVRIUM_DATA_DIR'],
            env: ws.env,
          })
          try {
            expect((await signIn(server.url, 'founder@example.com', piped)).status).toBe(200)
          } finally {
            await server.cleanup()
          }
          const empty = await runAdminWithInput(
            ['create', 'second@example.com', ws.configPath, '--password-stdin'],
            '',
            ws.env
          )
          expect(empty.exitCode).toBe(1)
          expect(empty.output).toContain('--password-stdin')
          expect(storedAdmin(ws.env, 'second@example.com')).toBeUndefined()
          const both = await runAdminWithInput(
            [
              'create',
              'third@example.com',
              ws.configPath,
              '--password',
              STRONG_PASSWORD,
              '--password-stdin',
            ],
            `${piped}\n`,
            ws.env
          )
          expect(both.exitCode).toBe(1)
          expect(storedAdmin(ws.env, 'third@example.com')).toBeUndefined()
        } finally {
          await rm(ws.dir, { recursive: true, force: true })
        }
      })

      const recovered = await makeWorkspace(AUTH_CONFIG)
      const lost = 'atelier-lost-pw-2026'
      try {
        await test.step('CLI-ADMIN-RESET-PASSWORD-001: reset-password prints a new password once, the old one is refused, the new one signs in, only that account is signed out', async () => {
          const created = await captureCliCommand(
            'admin',
            ['create', 'admin@localhost.sovrium', recovered.configPath, '--password', lost],
            { env: recovered.env }
          )
          expect(created.exitCode, created.stderr).toBe(0)
          const colleague = await captureCliCommand(
            'admin',
            [
              'create',
              'ines@atelier-moreau.example',
              recovered.configPath,
              '--password',
              STRONG_PASSWORD,
            ],
            { env: recovered.env }
          )
          expect(colleague.exitCode, colleague.stderr).toBe(0)
          const before = await startCliWithConfigFile(recovered.configPath, {
            port: 0,
            dataDir: recovered.env['SOVRIUM_DATA_DIR'],
            env: recovered.env,
          })
          const [laptop, colleagueSession] = await Promise.all([
            signIn(before.url, 'admin@localhost.sovrium', lost),
            signIn(before.url, 'ines@atelier-moreau.example', STRONG_PASSWORD),
          ]).finally(() => before.cleanup())
          expect(laptop.status).toBe(200)
          expect(colleagueSession.status).toBe(200)
          const reset = await captureCliCommand(
            'admin',
            ['reset-password', 'admin@localhost.sovrium', recovered.configPath],
            { env: recovered.env }
          )
          expect(reset.exitCode, reset.stderr).toBe(0)
          const output = resetOutputOf(reset.stdout)
          expect(output.email).toBe('admin@localhost.sovrium')
          expect(output.password.length).toBeGreaterThanOrEqual(16)
          expect(`${reset.stdout}\n${reset.stderr}`.split(output.password)).toHaveLength(2)
          const after = await startCliWithConfigFile(recovered.configPath, {
            port: 0,
            dataDir: recovered.env['SOVRIUM_DATA_DIR'],
            env: recovered.env,
          })
          try {
            expect((await signIn(after.url, 'admin@localhost.sovrium', lost)).status).not.toBe(200)
            expect(
              (await signIn(after.url, 'admin@localhost.sovrium', output.password)).status
            ).toBe(200)
            expect(await sessionEmail(after.url, laptop.cookie)).toBeUndefined()
            expect(await sessionEmail(after.url, colleagueSession.cookie)).toBe(
              'ines@atelier-moreau.example'
            )
          } finally {
            await after.cleanup()
          }
        })

        await test.step('CLI-ADMIN-RESET-PASSWORD-002: an address with no account exits 1 naming it and creates nothing', async () => {
          const reset = await captureCliCommand(
            'admin',
            ['reset-password', 'admin@localhost.sovrium.typo', recovered.configPath],
            { env: recovered.env }
          )
          expect(reset.exitCode).toBe(1)
          expect(reset.stderr).toContain('admin@localhost.sovrium.typo')
          expect(reset.stdout).not.toContain('"password"')
          expect(storedAdmin(recovered.env, 'admin@localhost.sovrium.typo')).toBeUndefined()
          expect(storedAdmin(recovered.env, 'admin@localhost.sovrium')?.role).toBe('admin')
        })
      } finally {
        await rm(recovered.dir, { recursive: true, force: true })
      }
    }
  )
})
