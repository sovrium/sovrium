/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { request as httpRequest } from 'node:http'
import {
  test,
  expect,
  createTempConfigFile,
  cleanupTempConfigFile,
  startCliWithConfigFile,
} from '@/specs/fixtures'

/**
 * E2E Tests for CLI Starting Server — Legacy Host → Canonical Path 301 Redirect
 *
 * Source: src/infrastructure/server/middleware/host-redirect.ts (hostRedirect),
 *         src/infrastructure/server/server.ts (createHonoApp early middleware mount)
 * User Story: US-CLI-STARTING-SERVER-LEGACY-HOST-REDIRECT
 *
 * Covers the env-var-gated legacy-host redirect capability: when both
 * SOVRIUM_REDIRECT_HOST and SOVRIUM_REDIRECT_HOST_TARGET are set, a request whose
 * (X-Forwarded-)Host matches the legacy host gets a path-preserving,
 * query-preserving 301 under the canonical origin (BASE_URL). When either env var
 * is unset the middleware is a complete no-op, and a non-matching host is
 * unaffected — protecting every other spec and deployment.
 */

const redirectConfig = JSON.stringify({
  name: 'legacy-host-redirect',
  pages: [
    {
      name: 'home',
      path: '/',
      components: [{ type: 'text', element: 'h1', content: 'Home' }],
    },
    {
      name: 'guide',
      path: '/getting-started',
      components: [{ type: 'text', element: 'h1', content: 'Getting started' }],
    },
  ],
})

/**
 * These requests name the legacy host in `X-Forwarded-Host`, the header a
 * reverse proxy writes — so the instance is booted behind a declared proxy.
 * Without one, a forwarding header is text any client typed, and the address
 * the instance acts on is the `Host` it was reached on (US-SECURITY-FORWARDED-
 * HOST-TRUST; `-006` below holds that for this redirect).
 */
const BEHIND_PROXY = { TRUSTED_PROXY_HOPS: '1' } as const

const REDIRECT_ENV = {
  SOVRIUM_REDIRECT_HOST: 'docs.example.com',
  SOVRIUM_REDIRECT_HOST_TARGET: '/en/docs',
  BASE_URL: 'https://canonical.example.com',
  ...BEHIND_PROXY,
} as const

/** GET `path` on `serverUrl` with the headers spelled out, `Host` included. */
const getWithHost = async (
  serverUrl: string,
  path: string,
  headers: Readonly<Record<string, string>>
): Promise<{ readonly status: number; readonly location: string | undefined }> => {
  const target = new URL(path, serverUrl)
  return new Promise((resolve, reject) => {
    const outgoing = httpRequest(
      { hostname: target.hostname, port: target.port, path: target.pathname, headers },
      (incoming) => {
        incoming.resume()
        incoming.on('end', () =>
          resolve({ status: incoming.statusCode ?? 0, location: incoming.headers.location })
        )
        incoming.on('error', reject)
      }
    )
    outgoing.on('error', reject)
    outgoing.end()
  })
}

test.describe('US-CLI-STARTING-SERVER-LEGACY-HOST-REDIRECT: Legacy Host Redirect', () => {
  // ==========================================================================
  // @spec tests - EXHAUSTIVE coverage (one test per acceptance criterion)
  // ==========================================================================

  test(
    'CLI-STARTING-SERVER-LEGACY-REDIRECT-001: matching host at root 301s to the target prefix (no trailing slash)',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A server with the legacy-host redirect configured + a canonical BASE_URL
      const configPath = await createTempConfigFile(redirectConfig, 'json')

      try {
        const server = await startCliWithConfigFile(configPath, {
          port: 0,
          env: { ...REDIRECT_ENV },
        })

        try {
          // WHEN: Requesting the docs-zone root via the legacy host
          const response = await fetch(`${server.url}/`, {
            headers: { 'X-Forwarded-Host': 'docs.example.com' },
            redirect: 'manual',
          })

          // THEN: It is a 301 to the canonical origin + target prefix, with NO
          // trailing slash after the prefix (root path is not re-appended).
          expect(response.status).toBe(301)
          expect(response.headers.get('location')).toBe('https://canonical.example.com/en/docs')
        } finally {
          await server.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-STARTING-SERVER-LEGACY-REDIRECT-002: matching host at a deep path appends the path under the prefix',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A server with the legacy-host redirect configured
      const configPath = await createTempConfigFile(redirectConfig, 'json')

      try {
        const server = await startCliWithConfigFile(configPath, {
          port: 0,
          env: { ...REDIRECT_ENV },
        })

        try {
          // WHEN: Requesting a deep legacy path
          const response = await fetch(`${server.url}/getting-started`, {
            headers: { 'X-Forwarded-Host': 'docs.example.com' },
            redirect: 'manual',
          })

          // THEN: The path is appended directly under the target prefix
          expect(response.status).toBe(301)
          expect(response.headers.get('location')).toBe(
            'https://canonical.example.com/en/docs/getting-started'
          )
        } finally {
          await server.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-STARTING-SERVER-LEGACY-REDIRECT-003: the query string is preserved on redirect',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A server with the legacy-host redirect configured
      const configPath = await createTempConfigFile(redirectConfig, 'json')

      try {
        const server = await startCliWithConfigFile(configPath, {
          port: 0,
          env: { ...REDIRECT_ENV },
        })

        try {
          // WHEN: Requesting a legacy path that carries a query string
          const response = await fetch(`${server.url}/getting-started?utm=x&ref=y`, {
            headers: { 'X-Forwarded-Host': 'docs.example.com' },
            redirect: 'manual',
          })

          // THEN: The query string is carried through to the canonical URL verbatim
          expect(response.status).toBe(301)
          expect(response.headers.get('location')).toBe(
            'https://canonical.example.com/en/docs/getting-started?utm=x&ref=y'
          )
        } finally {
          await server.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-STARTING-SERVER-LEGACY-REDIRECT-004: a non-matching host is served normally (not redirected)',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A server with the legacy-host redirect configured
      const configPath = await createTempConfigFile(redirectConfig, 'json')

      try {
        const server = await startCliWithConfigFile(configPath, {
          port: 0,
          env: { ...REDIRECT_ENV },
        })

        try {
          // WHEN: Requesting the same root path via a DIFFERENT host
          const response = await fetch(`${server.url}/`, {
            headers: { 'X-Forwarded-Host': 'other.example.com' },
            redirect: 'manual',
          })
          const body = await response.text()

          // THEN: No redirect — the page is served normally
          expect(response.status).toBe(200)
          expect(response.headers.get('location')).toBeNull()
          expect(body).toContain('Home')
        } finally {
          await server.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-STARTING-SERVER-LEGACY-REDIRECT-005: unset env vars are a complete no-op (matching host still served)',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A server WITHOUT the redirect env vars set
      const configPath = await createTempConfigFile(redirectConfig, 'json')

      try {
        // Behind a proxy, so the forwarded host IS believed and the no-op is the
        // unset redirect, not an ignored header.
        const server = await startCliWithConfigFile(configPath, {
          port: 0,
          env: { ...BEHIND_PROXY },
        })

        try {
          // WHEN: Requesting a path via the would-be legacy host
          const response = await fetch(`${server.url}/getting-started`, {
            headers: { 'X-Forwarded-Host': 'docs.example.com' },
            redirect: 'manual',
          })
          const body = await response.text()

          // THEN: The middleware is a complete no-op — the page is served normally
          expect(response.status).toBe(200)
          expect(response.headers.get('location')).toBeNull()
          expect(body).toContain('Getting started')
        } finally {
          await server.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  test(
    'CLI-STARTING-SERVER-LEGACY-REDIRECT-006: with no declared proxy, a client-sent X-Forwarded-Host does not trigger the redirect',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the legacy-host redirect configured, and NO trusted proxy
      const configPath = await createTempConfigFile(redirectConfig, 'json')

      try {
        const server = await startCliWithConfigFile(configPath, {
          port: 0,
          env: {
            SOVRIUM_REDIRECT_HOST: 'docs.example.com',
            SOVRIUM_REDIRECT_HOST_TARGET: '/en/docs',
            BASE_URL: 'https://canonical.example.com',
          },
        })

        try {
          // THEN (control): a request addressed to the legacy host itself redirects
          const direct = await getWithHost(server.url, '/getting-started', {
            host: 'docs.example.com',
          })
          expect(direct.status).toBe(301)
          expect(direct.location).toBe('https://canonical.example.com/en/docs/getting-started')

          // WHEN: a client addressing the instance directly claims the legacy
          // host in a forwarding header no proxy wrote
          const forged = await getWithHost(server.url, '/getting-started', {
            host: new URL(server.url).host,
            'x-forwarded-host': 'docs.example.com',
          })

          // THEN: the header is not believed — the page is served, not redirected
          expect(forged.status).toBe(200)
          expect(forged.location).toBeUndefined()
        } finally {
          await server.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
      }
    }
  )

  // ==========================================================================
  // @regression test - ONE optimized integration test covering all @spec
  // acceptance criteria in this file as test.step() sections.
  // ==========================================================================

  test(
    'CLI-STARTING-SERVER-LEGACY-REDIRECT-REGRESSION: full legacy-host-redirect workflow',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      // GIVEN: An app with a docs root + a deep page, one server with the redirect
      // configured (matching + non-matching host) and one server with it unset.
      const configPath = await createTempConfigFile(redirectConfig, 'json')

      try {
        // First server: legacy-host redirect configured with a canonical BASE_URL.
        const server = await startCliWithConfigFile(configPath, {
          port: 0,
          env: { ...REDIRECT_ENV },
        })
        try {
          await test.step('CLI-STARTING-SERVER-LEGACY-REDIRECT-001: root 301s to the prefix (no trailing slash)', async () => {
            const response = await fetch(`${server.url}/`, {
              headers: { 'X-Forwarded-Host': 'docs.example.com' },
              redirect: 'manual',
            })
            expect(response.status).toBe(301)
            expect(response.headers.get('location')).toBe('https://canonical.example.com/en/docs')
          })

          await test.step('CLI-STARTING-SERVER-LEGACY-REDIRECT-002: deep path is appended under the prefix', async () => {
            const response = await fetch(`${server.url}/getting-started`, {
              headers: { 'X-Forwarded-Host': 'docs.example.com' },
              redirect: 'manual',
            })
            expect(response.status).toBe(301)
            expect(response.headers.get('location')).toBe(
              'https://canonical.example.com/en/docs/getting-started'
            )
          })

          await test.step('CLI-STARTING-SERVER-LEGACY-REDIRECT-003: query string is preserved', async () => {
            const response = await fetch(`${server.url}/getting-started?utm=x&ref=y`, {
              headers: { 'X-Forwarded-Host': 'docs.example.com' },
              redirect: 'manual',
            })
            expect(response.status).toBe(301)
            expect(response.headers.get('location')).toBe(
              'https://canonical.example.com/en/docs/getting-started?utm=x&ref=y'
            )
          })

          await test.step('CLI-STARTING-SERVER-LEGACY-REDIRECT-004: non-matching host is served normally', async () => {
            const response = await fetch(`${server.url}/`, {
              headers: { 'X-Forwarded-Host': 'other.example.com' },
              redirect: 'manual',
            })
            const body = await response.text()
            expect(response.status).toBe(200)
            expect(response.headers.get('location')).toBeNull()
            expect(body).toContain('Home')
          })
        } finally {
          await server.cleanup()
        }

        // Second server: redirect env UNSET — the middleware must be a no-op.
        const noEnvServer = await startCliWithConfigFile(configPath, {
          port: 0,
          env: { ...BEHIND_PROXY },
        })
        try {
          await test.step('CLI-STARTING-SERVER-LEGACY-REDIRECT-005: unset env vars are a complete no-op', async () => {
            const response = await fetch(`${noEnvServer.url}/getting-started`, {
              headers: { 'X-Forwarded-Host': 'docs.example.com' },
              redirect: 'manual',
            })
            const body = await response.text()
            expect(response.status).toBe(200)
            expect(response.headers.get('location')).toBeNull()
            expect(body).toContain('Getting started')
          })
        } finally {
          await noEnvServer.cleanup()
        }
      } finally {
        await cleanupTempConfigFile(configPath)
      }

      {
        const { configPath } =
          await test.step('CLI-STARTING-SERVER-LEGACY-REDIRECT-REGRESSION-2: only a declared proxy may name the legacy host in a forwarding header', async () => {
            const configPath = await createTempConfigFile(redirectConfig, 'json')
            return { configPath }
          })

        try {
          const server = await startCliWithConfigFile(configPath, {
            port: 0,
            env: {
              SOVRIUM_REDIRECT_HOST: 'docs.example.com',
              SOVRIUM_REDIRECT_HOST_TARGET: '/en/docs',
              BASE_URL: 'https://canonical.example.com',
            },
          })
          try {
            await test.step('CLI-STARTING-SERVER-LEGACY-REDIRECT-006: a forged forwarded host is served, not redirected', async () => {
              const forged = await getWithHost(server.url, '/getting-started', {
                host: new URL(server.url).host,
                'x-forwarded-host': 'docs.example.com',
              })
              expect(forged.status).toBe(200)
            })
          } finally {
            await server.cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      }
    }
  )
})
