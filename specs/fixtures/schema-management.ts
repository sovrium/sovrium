/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Bootstrap-Mode Test Helpers
 *
 * Sovrium is config code-only (ADR-022): it has no route that edits the config, so
 * there is none to help with here.
 *
 * These helpers cover the FIRST-ADMIN BOOTSTRAP surface, which is auth infra, not
 * config editing:
 *
 *   - {@link startBootstrapServer}  spawn a CLI server in bootstrap mode (no
 *                                   auth env) that prints a one-time first-admin
 *                                   token to stdout at startup
 *   - {@link fakeBootstrapToken}    a syntactically-valid but unrecognised token
 *                                   for negative-path tests
 *
 * The `startBootstrapServer` Playwright fixture in `specs/fixtures.ts` wraps the
 * helper below to wire a per-test PostgreSQL database.
 */

import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TEST_ENCRYPTION_KEY, createTempConfigFile, cleanupTempConfigFile } from './cli'
import { announceStartedDatabase } from './default-database'
import { childBaseEnv } from './inprocess-env'
import { sovriumArgv } from './spawn-sovrium'

// ---------------------------------------------------------------------------
// Bootstrap-mode server orchestration
// ---------------------------------------------------------------------------

export interface BootstrapServerHandle {
  readonly serverUrl: string
  readonly bootstrapToken: string
  readonly stop: () => Promise<void>
}

/**
 * Options for {@link startBootstrapServer}.
 *
 * - `databaseUrl` — when provided, the spawned server connects to this
 *   Postgres database. The caller is responsible for provisioning it. When
 *   omitted, the server falls back to an isolated per-spawn SQLite database
 *   in a temp dir (good for stdout-only assertions but `executeQuery` from
 *   the fixture WILL NOT see its rows).
 *
 * When using executeQuery in a spec, you MUST provide a databaseUrl that
 * points at the same Postgres database the executeQuery fixture talks to —
 * use the `startBootstrapServer` Playwright fixture (re-exported via the
 * main fixture object) to wire this automatically.
 */
export interface BootstrapServerOptions {
  readonly databaseUrl?: string
}

/**
 * Spawn a CLI server in **bootstrap mode**: no `AUTH_ADMIN_EMAIL`, no
 * pre-existing users. The server prints a one-time bootstrap token to
 * stdout at startup; this helper parses it out and returns it.
 *
 * The returned `serverUrl` is the random ephemeral port assigned by the
 * OS (PORT=0). The returned `stop` cleanly tears the server down.
 *
 * Specs MUST always call `await handle.stop()` in a try/finally — the
 * bootstrap server holds a real database connection and a process slot.
 *
 * @param schema The app schema to start with. Must include `auth` so
 *               the bootstrap-claim route mounts. If omitted, a minimal
 *               `{ name: 'bootstrap-test', auth: { strategies: [{ type: 'emailAndPassword' }] } }`
 *               is used.
 * @example
 * ```ts
 * const handle = await startBootstrapServer()
 * try {
 *   const response = await request.post(`${handle.serverUrl}/api/admin/bootstrap/claim`, {
 *     headers: { Authorization: `Bearer ${handle.bootstrapToken}` },
 *     data: { email: 'admin@example.com', password: 'AdminPass123!', name: 'Admin' },
 *   })
 *   expect(response.status()).toBe(200)
 * } finally {
 *   await handle.stop()
 * }
 * ```
 */
export const startBootstrapServer = async (
  schema?: Record<string, unknown>,
  options?: BootstrapServerOptions
): Promise<BootstrapServerHandle> => {
  const configPath = await createTempConfigFile(
    JSON.stringify(
      schema ?? {
        name: 'bootstrap-test',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      }
    ),
    'json'
  )
  const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-lock-bootstrap-'))
  // Per-spawn isolated data dir so each bootstrap server uses its own SQLite
  // database. Without this, every spawn shares `./.sovrium/database.db` and
  // the bootstrap window closes after the first test creates a user. Only
  // used when no `databaseUrl` is provided.
  const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-data-bootstrap-'))

  // Critical: AUTH_ADMIN_EMAIL must NOT be set (env-var bootstrap path
  // suppresses token generation). The connection URL must be set so the
  // user-count probe in isBootstrapMode() works.
  return new Promise<BootstrapServerHandle>((resolve, reject) => {
    const cli = sovriumArgv(['start', configPath])
    const child = spawn(...cli, {
      env: {
        ...childBaseEnv(),
        PORT: '0',
        SOVRIUM_LOCK_DIR: lockDir,
        SOVRIUM_DATA_DIR: dataDir,
        SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
        // Database routing:
        //   - if `databaseUrl` is provided, point the server at it so the
        //     `executeQuery` fixture (which talks to the same Postgres DB)
        //     observes the server's writes (auth.user, system.sovrium_bootstrap_tokens).
        //   - otherwise, force-empty DATABASE_URL so the server falls back
        //     to the per-spawn isolated SQLite database in `SOVRIUM_DATA_DIR`.
        DATABASE_URL: options?.databaseUrl ?? '',
        // Explicitly clear AUTH_ADMIN_* so we exercise the token path
        AUTH_ADMIN_EMAIL: '',
        AUTH_ADMIN_PASSWORD: '',
        AUTH_ADMIN_NAME: '',
      } as Record<string, string>,
      stdio: 'pipe',
      cwd: process.cwd(),
    })

    const chunks: string[] = []
    const state = { resolved: false }

    const settle = (): void => {
      const output = chunks.join('')
      const port = extractPort(output)
      const token = extractBootstrapToken(output)
      if (port !== undefined && token !== undefined && !state.resolved) {
        state.resolved = true
        announceStartedDatabase(options?.databaseUrl)
        resolve({
          serverUrl: `http://localhost:${port}`,
          bootstrapToken: token,
          stop: async () => {
            child.kill('SIGTERM')
            await cleanupTempConfigFile(configPath)
            await new Promise<void>((r) => {
              child.on('exit', () => r())
              setTimeout(() => {
                child.kill('SIGKILL')
                r()
              }, 2000)
            })
          },
        })
      }
    }

    child.stdout?.on('data', (data: Buffer) => {
      chunks.push(data.toString())
      settle()
    })
    child.stderr?.on('data', (data: Buffer) => {
      chunks.push(data.toString())
      settle()
    })

    child.on('error', (error) => {
      if (!state.resolved) {
        state.resolved = true
        reject(new Error(`Failed to start bootstrap server: ${error.message}`))
      }
    })

    // 30s safety timeout
    setTimeout(() => {
      if (!state.resolved) {
        state.resolved = true
        child.kill('SIGKILL')
        const captured = chunks.join('')
        reject(
          new Error(
            `Timed out waiting for bootstrap server. Captured output:\n${captured.slice(-2000)}`
          )
        )
      }
    }, 30_000)
  })
}

const PORT_RE = /(?:listening on|server started|http:\/\/localhost):?\s*(?:.*?:)?(\d+)/i

const extractPort = (output: string): number | undefined => {
  const match = PORT_RE.exec(output)
  if (!match || !match[1]) return undefined
  const port = parseInt(match[1], 10)
  return Number.isFinite(port) && port > 0 ? port : undefined
}

// Match the marker (e.g. "bootstrap token", "first-admin token", "claim token") then the
// 64-hex token anywhere downstream (possibly across blank lines), with `s` flag so `.`
// matches newlines. In the startup banner the token appears on the line BELOW its marker:
//   → First-admin token (POST /api/admin/bootstrap/claim):
//     <64-hex-token>
// (the regex also accepts "SOVRIUM BOOTSTRAP TOKEN" as the marker).
const BOOTSTRAP_TOKEN_RE = /(?:bootstrap token|first-admin token|claim token).*?([a-f0-9]{64})/is

const extractBootstrapToken = (output: string): string | undefined => {
  const match = BOOTSTRAP_TOKEN_RE.exec(output)
  return match?.[1]
}

// ---------------------------------------------------------------------------
// Token utilities
// ---------------------------------------------------------------------------

/**
 * Generate a 64-char hex token (32 bytes) suitable for use as a one-time
 * bootstrap token in negative-path tests (e.g. "wrong token returns 401").
 *
 * Real bootstrap tokens are generated server-side at boot; this helper is
 * for spec authors who need a syntactically-valid but unrecognised token.
 */
export const fakeBootstrapToken = (): string => randomBytes(32).toString('hex')
