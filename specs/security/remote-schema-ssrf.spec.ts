/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect, TEST_ENCRYPTION_KEY } from '@/specs/fixtures'
import { sovriumArgv } from '@/specs/fixtures/spawn-sovrium'
import type { Duplex } from 'node:stream'

/**
 * E2E specs for remote-schema SSRF guarding (`fetchRemoteSchema` outbound-URL
 * validation).
 *
 * Source: src/infrastructure/config/remote-loader.ts (`fetchRemoteSchema`),
 *         src/infrastructure/egress/validate-outbound-url.ts
 *
 * ──────────────────────────────────────────────────────────────────────────
 * SECURITY CONTRACT — remote schema loading must not be an SSRF primitive.
 * ──────────────────────────────────────────────────────────────────────────
 * `APP_SCHEMA` may be a URL; the CLI fetches it via `fetchRemoteSchema`, which
 * runs `validateOutboundUrl(url)` first; private/loopback/link-local targets are
 * rejected and the fetch never happens. SSRF protection is ALWAYS on and only
 * relaxes under the explicit `SOVRIUM_ALLOW_PRIVATE_OUTBOUND=1` opt-out.
 *
 * HARNESS NOTE: `specs/global-setup.ts` sets
 * `SOVRIUM_ALLOW_PRIVATE_OUTBOUND='1'` so the webhook/http suites can reach
 * `127.0.0.1:42xx`. These specs therefore spawn the CLI with that flag
 * EXPLICITLY BLANKED, so SSRF enforcement is active and the private-host
 * schema URL is rejected. A public-host URL with the flag set proves the
 * opt-out path still works.
 */

const PRIVATE_SCHEMA_URL = 'http://127.0.0.1:9/schema.json'
const RFC1918_SCHEMA_URL = 'http://10.0.0.1/schema.json'

/**
 * Spawn `sovrium start` with `APP_SCHEMA` set to a URL (no positional config
 * arg) and resolve once the process exits or a 12s safety timeout elapses.
 * Returns the combined stdout+stderr and the exit code.
 */
async function startWithRemoteSchema(
  appSchemaUrl: string,
  env: Record<string, string>
): Promise<{ output: string; exitCode: number | null }> {
  const lockDir = await mkdtemp(join(tmpdir(), 'sovrium-lock-ssrf-'))
  return new Promise<{ output: string; exitCode: number | null }>((resolve) => {
    const child = spawn(...sovriumArgv(['start']), {
      env: {
        ...process.env,
        PORT: '0',
        SOVRIUM_LOCK_DIR: lockDir,
        SOVRIUM_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
        APP_SCHEMA: appSchemaUrl,
        ...env,
      },
      stdio: 'pipe',
      cwd: process.cwd(),
    })

    const chunks: string[] = []
    child.stdout?.on('data', (d: Buffer) => chunks.push(d.toString()))
    child.stderr?.on('data', (d: Buffer) => chunks.push(d.toString()))

    const finish = (exitCode: number | null) => {
      resolve({ output: chunks.join(''), exitCode })
    }

    // If the server unexpectedly boots, kill it once a URL is printed.
    const interval = setInterval(() => {
      if (chunks.join('').includes('http://localhost:')) {
        clearInterval(interval)
        child.kill()
        finish(0)
      }
    }, 100)

    child.on('exit', (code) => {
      clearInterval(interval)
      finish(code)
    })
    child.on('error', () => {
      clearInterval(interval)
      finish(null)
    })

    setTimeout(() => {
      clearInterval(interval)
      child.kill()
      finish(null)
    }, 12_000)
  }).finally(() => rm(lockDir, { recursive: true, force: true }).catch(() => {}))
}

/**
 * How many hops the chain below takes before it serves a real schema.
 *
 * Seven, so the chain is over any cap at or below five while staying well under
 * the twenty `fetch` follows by default — the point is to exercise Sovrium's
 * limit, not the runtime's.
 */
const REDIRECT_CHAIN_HOPS = 7

/** A minimal config the redirect chain eventually serves. */
const SERVED_SCHEMA = JSON.stringify({
  name: 'redirected-schema-app',
  pages: [{ name: 'home', path: '/', components: [{ type: 'text', content: 'REDIRECT_TARGET' }] }],
})

/**
 * Serve a chain of same-origin 302s at `/hop/<n>.json`, ending at a VALID schema.
 *
 * Every individual hop is unobjectionable and the destination decodes cleanly, so
 * the only thing that can refuse this is a hop LIMIT. That is what makes the
 * criterion about the limit rather than about the guard.
 */
function startRedirectingSchemaHost(): Promise<{
  readonly server: Server
  readonly origin: string
}> {
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      const hop = /^\/hop\/(\d+)\.json$/.exec(req.url ?? '')
      if (hop) {
        const index = Number(hop[1])
        if (index >= REDIRECT_CHAIN_HOPS) {
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(SERVED_SCHEMA)
          return
        }
        res.writeHead(302, { Location: `/hop/${String(index + 1)}.json` })
        res.end()
        return
      }
      res.writeHead(404)
      res.end('not found')
    })
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address !== null ? address.port : 0
      resolve({ server, origin: `http://127.0.0.1:${port}` })
    })
  })
}

/**
 * A name that spells nothing private and that the engine's resolver answers
 * with 127.0.0.1 through the test hint (`SOVRIUM_TEST_RESOLVE_HOST`). The hint
 * is honoured only while the deployment's address is loopback, so the boot
 * below pins a loopback bind host and no `BASE_URL`.
 */
const PRIVATE_HOP_HOST = 'billing-sidecar.test'

/** The publisher's name: reached only through the proxy below, never resolved by the machine. */
const PUBLISHER_HOST = 'config.partner.example'

/**
 * A publisher whose schema URL 302s to `https://billing-sidecar.test/…`, behind
 * a local HTTP proxy that COUNTS every tunnel asked for the private hop.
 *
 * Every name leaves through this proxy: the publisher's plain-http request is
 * answered by it directly, and the https hop arrives as a `CONNECT`, counted
 * and cut. A hop the guard wrongly follows therefore moves the counter instead
 * of failing at the machine's resolver, so the counter — not the exit code — is
 * the oracle. `relaxed` sets the opt-out with everything else unchanged: each
 * criterion's control.
 */
async function startPrivateHopPublisher(): Promise<{
  readonly entry: string
  readonly env: (options?: { readonly relaxed?: boolean }) => Record<string, string>
  readonly privateHopConnects: () => number
  readonly close: () => Promise<void>
}> {
  const tunnels: string[] = []
  const proxy = createServer((req, res) => {
    const url = URL.parse(req.url ?? '')
    if (url?.hostname === PUBLISHER_HOST && url.pathname === '/schema.json') {
      res.writeHead(302, { Location: `https://${PRIVATE_HOP_HOST}/internal/schema.json` })
      res.end()
      return
    }
    res.writeHead(404)
    res.end('not found')
  })
  proxy.on('connect', (req: IncomingMessage, socket: Duplex) => {
    tunnels.push(req.url ?? '')
    socket.destroy()
  })
  await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve))
  const address = proxy.address()
  const origin = `http://127.0.0.1:${typeof address === 'object' && address !== null ? address.port : 0}`
  const direct = 'localhost,127.0.0.1,::1'
  return {
    entry: `http://${PUBLISHER_HOST}/schema.json`,
    env: (options = {}) => ({
      SOVRIUM_ALLOW_PRIVATE_OUTBOUND: options.relaxed === true ? '1' : '',
      SOVRIUM_TEST_RESOLVE_HOST: `${PRIVATE_HOP_HOST}=127.0.0.1`,
      SOVRIUM_BIND_HOST: '127.0.0.1',
      HOSTNAME: '',
      BASE_URL: '',
      HTTP_PROXY: origin,
      http_proxy: origin,
      HTTPS_PROXY: origin,
      https_proxy: origin,
      NO_PROXY: direct,
      no_proxy: direct,
    }),
    privateHopConnects: () =>
      tunnels.filter((target) => target.startsWith(`${PRIVATE_HOP_HOST}:`)).length,
    close: () =>
      new Promise((resolve) => {
        proxy.closeAllConnections()
        proxy.close(() => resolve())
      }),
  }
}

test.describe('US-SECURITY-REMOTE-SCHEMA-SSRF: remote schema loading is SSRF-guarded', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'API-SECURITY-REMOTE-SSRF-001: a loopback APP_SCHEMA URL is rejected (SSRF guard, not fetched)',
    { tag: ['@spec', '@domain:infrastructure'] },
    async () => {
      // GIVEN/WHEN: Boot with APP_SCHEMA pointing at a loopback host and SSRF
      // enforcement ON (the global opt-out explicitly blanked).
      const { output, exitCode } = await startWithRemoteSchema(PRIVATE_SCHEMA_URL, {
        SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '',
      })

      // THEN: Boot fails — the private/loopback target is blocked BEFORE any
      // fetch. The process must exit non-zero and never print a ready banner.
      expect(exitCode).not.toBe(0)
      expect(output).not.toContain('http://localhost:')
      expect(output).toMatch(/blocked|not allowed|private|loopback|ssrf|outbound/i)
    }
  )

  test(
    'API-SECURITY-REMOTE-SSRF-002: an RFC1918 APP_SCHEMA URL is rejected (SSRF guard)',
    { tag: ['@spec', '@domain:infrastructure'] },
    async () => {
      // GIVEN/WHEN: Boot with APP_SCHEMA pointing at a private RFC1918 host and
      // SSRF enforcement ON.
      const { output, exitCode } = await startWithRemoteSchema(RFC1918_SCHEMA_URL, {
        SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '',
      })

      // THEN: Boot fails — the private target is blocked before any fetch.
      expect(exitCode).not.toBe(0)
      expect(output).not.toContain('http://localhost:')
      expect(output).toMatch(/blocked|not allowed|private|loopback|ssrf|outbound/i)
    }
  )

  test(
    'API-SECURITY-REMOTE-SSRF-003: an APP_SCHEMA redirect chain longer than the hop cap is refused, and the final document never boots',
    { tag: ['@spec', '@domain:infrastructure'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: a host serving a seven-hop chain of same-origin 302s that ends at
      //        a valid config, with the SSRF opt-out set so the loopback entry
      //        point is reachable at all.
      //
      // Every individual hop here is unobjectionable and the destination decodes cleanly, so the
      // only thing that can refuse it is a hop LIMIT: this criterion is about the limit, not about
      // the guard.
      const host = await startRedirectingSchemaHost()
      // An isolated data dir, so a boot that succeeded would open no database in the repository's
      // own working directory.
      const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-data-ssrf-'))

      try {
        // WHEN: the server boots with APP_SCHEMA pointing at the entry point
        const { output, exitCode } = await startWithRemoteSchema(`${host.origin}/hop/0.json`, {
          SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1',
          SOVRIUM_DATA_DIR: dataDir,
        })

        // THEN: boot fails, and the redirected document never becomes the app.
        //
        // The side effect is the discriminator, not the exit code: a chain followed to its end
        // would boot on the schema the seventh hop serves and print a ready banner. Neither
        // assertion below can be satisfied by an unrelated boot failure.
        expect(
          output,
          `the server booted on a schema reached through seven unchecked redirects — the config a ` +
            `deployment runs was chosen by whoever controls the last hop:\n${output}`
        ).not.toContain('http://localhost:')
        expect(exitCode).not.toBe(0)

        // AND: the refusal says a redirect was involved, so an operator whose
        // legitimate schema URL redirects once can tell this from a dead host.
        expect(output).toMatch(/redirect/i)
      } finally {
        host.server.close()
        await rm(dataDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'API-SECURITY-REMOTE-SSRF-004: an APP_SCHEMA redirect hop whose host name resolves to a private address is refused at boot, and the hop receives no request',
    { tag: ['@spec', '@domain:infrastructure'] },
    async () => {
      test.setTimeout(90_000)
      // GIVEN: a public-looking schema URL whose publisher 302s to
      // billing-sidecar.test — a name that spells nothing private and resolves
      // to 127.0.0.1, as an internal service's name resolves to its address
      const publisher = await startPrivateHopPublisher()
      const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-data-ssrf-'))
      try {
        // WHEN: the server boots with the guard on
        const { output, exitCode } = await startWithRemoteSchema(publisher.entry, {
          ...publisher.env(),
          SOVRIUM_DATA_DIR: dataDir,
        })

        // THEN: the private hop received no request at all — the counter is
        // the oracle, so a boot that failed for another reason cannot pass
        expect(
          publisher.privateHopConnects(),
          `the redirect hop to ${PRIVATE_HOP_HOST} was followed:\n${output}`
        ).toBe(0)

        // AND: the boot fails naming the hop as a private-network address,
        // saying every redirect hop is checked and how the operator relaxes it
        expect(exitCode).not.toBe(0)
        expect(output).not.toContain('http://localhost:')
        expect(output).toContain(PRIVATE_HOP_HOST)
        expect(output).toMatch(/private/i)
        expect(output).toMatch(/every redirect hop/i)
        expect(output).toContain('SOVRIUM_ALLOW_PRIVATE_OUTBOUND')

        // AND (control): relaxed, the very same chain reaches the hop — so the
        // zero above is the guard, not a chain that stopped early
        await startWithRemoteSchema(publisher.entry, {
          ...publisher.env({ relaxed: true }),
          SOVRIUM_DATA_DIR: dataDir,
        })
        expect(publisher.privateHopConnects()).toBeGreaterThan(0)
      } finally {
        await publisher.close()
        await rm(dataDir, { recursive: true, force: true })
      }
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'API-SECURITY-REMOTE-SSRF-REGRESSION: private-host schema URLs are blocked when SSRF is enforced',
    { tag: ['@regression', '@domain:infrastructure'] },
    async () => {
      test.setTimeout(120_000)

      await test.step('API-SECURITY-REMOTE-SSRF-001: loopback URL blocked', async () => {
        const { output, exitCode } = await startWithRemoteSchema(PRIVATE_SCHEMA_URL, {
          SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '',
        })
        expect(exitCode).not.toBe(0)
        expect(output).toMatch(/blocked|not allowed|private|loopback|ssrf|outbound/i)
      })

      await test.step('API-SECURITY-REMOTE-SSRF-002: RFC1918 URL blocked', async () => {
        const { output, exitCode } = await startWithRemoteSchema(RFC1918_SCHEMA_URL, {
          SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '',
        })
        expect(exitCode).not.toBe(0)
        expect(output).toMatch(/blocked|not allowed|private|loopback|ssrf|outbound/i)
      })

      // ── Story: API-SECURITY-REMOTE-SSRF-REGRESSION-2 ──
      {
        await test.step('API-SECURITY-REMOTE-SSRF-REGRESSION-2: an unchecked redirect chain cannot choose the schema a deployment boots — API-SECURITY-REMOTE-SSRF-003: a chain longer than the cap is refused before boot', async () => {
          const host = await startRedirectingSchemaHost()
          const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-data-ssrf-reg-'))
          try {
            const { output, exitCode } = await startWithRemoteSchema(`${host.origin}/hop/0.json`, {
              SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1',
              SOVRIUM_DATA_DIR: dataDir,
            })
            expect(output).not.toContain('http://localhost:')
            expect(exitCode).not.toBe(0)
            expect(output).toMatch(/redirect/i)
          } finally {
            host.server.close()
            await rm(dataDir, { recursive: true, force: true })
          }
        })

        await test.step('API-SECURITY-REMOTE-SSRF-004: a redirect hop whose name resolves to a private address is refused at boot', async () => {
          const publisher = await startPrivateHopPublisher()
          const dataDir = await mkdtemp(join(tmpdir(), 'sovrium-data-ssrf-reg-'))
          try {
            const { output, exitCode } = await startWithRemoteSchema(publisher.entry, {
              ...publisher.env(),
              SOVRIUM_DATA_DIR: dataDir,
            })
            expect(publisher.privateHopConnects()).toBe(0)
            expect(exitCode).not.toBe(0)
            expect(output).toContain(PRIVATE_HOP_HOST)
            expect(output).toMatch(/every redirect hop/i)
          } finally {
            await publisher.close()
            await rm(dataDir, { recursive: true, force: true })
          }
        })
      }
    }
  )
})
