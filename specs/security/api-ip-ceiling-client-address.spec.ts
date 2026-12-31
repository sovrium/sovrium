/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { reachableNetworkAddress } from '@/specs/fixtures/network-address'
import { bootRefusal } from '@/specs/fixtures/posture-flags'
import type { APIRequestContext, APIResponse } from '@playwright/test'

/**
 * E2E Tests for the client's address behind a proxy
 *
 * Source: src/domain/kernel/url/client-ip.ts, src/presentation/api/middleware/client-ip.ts
 * User story: docs/user-stories/as-developer/security/api-ip-ceiling-client-address.md
 * Decision: DEC-1471
 *
 * The address is observed through the per-address API ceiling: a ceiling of
 * 30 requests per 60-second window on the user directory, a route with no
 * limit of its own that answers 401 to a caller who is not signed in. Requests
 * the reader counts on ONE address are refused at the 31st; requests it counts
 * on different addresses are not. Every test opens its own server, so the
 * budgets start empty.
 *
 * The file stays on the spawned server: every boot varies TRUSTED_PROXY_HOPS
 * and TRUSTED_CLIENT_IP_HEADER, which the reader decodes once per process,
 * and two criteria read a boot refusal and the server's log.
 */

/** An app whose user directory has no rate limit of its own. */
const DIRECTORY_APP = {
  name: 'harbour-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
} as const

/** A ceiling small enough to reach in a few dozen requests. */
const TEST_CEILING = 30

/** The boot options every ceiling criterion shares, plus its proxy settings. */
const ceilingBoot = (proxy: Readonly<Record<string, string>>) => ({
  rateLimitWindowSeconds: 60,
  env: { API_IP_RATE_LIMIT: String(TEST_CEILING), ...proxy },
})

/** Assert the canonical rate-limit refusal: 429, a Retry-After, the shared envelope. */
const expectRateLimitedRefusal = async (response: APIResponse): Promise<void> => {
  expect(response.status()).toBe(429)
  expect(Number(response.headers()['retry-after'])).toBeGreaterThan(0)
  const body = await response.json()
  expect(body.code).toBe('RATE_LIMITED')
}

/**
 * Send `TEST_CEILING` directory reads, the i-th carrying `headersFor(i)`, and
 * return the statuses. None of them may be refused for rate: the 31st request
 * is the one each criterion judges.
 */
const spendCeiling = async (
  caller: APIRequestContext,
  headersFor: (i: number) => Readonly<Record<string, string>>
): Promise<readonly number[]> => {
  const statuses: number[] = []
  for (let i = 0; i < TEST_CEILING; i++) {
    statuses.push((await caller.get('/api/users/directory', { headers: headersFor(i) })).status())
  }
  return statuses
}

/** Why criterion 010 cannot run on this host: no network address of its own answers. */
const unreachableReason = (tried: readonly string[]): string =>
  `no non-loopback IPv4 address of this machine accepts a connection to the server (tried: ${tried.join(', ') || 'none'}), so a second client address cannot be observed here`

/** The connection's own address as a local test server sees it. */
const LOCAL_PEER = ['127.0.0.1', '::1']

test.describe('US-SECURITY-API-IP-CEILING-CLIENT-ADDRESS: The client address behind a proxy', () => {
  test(
    'API-SECURITY-CLIENT-ADDRESS-001: with one declared proxy and no X-Forwarded-For, X-Real-IP and CF-Connecting-IP are not read',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: one declared proxy, no header named, and a ceiling of 30
      await startServerWithSchema(DIRECTORY_APP, ceilingBoot({ TRUSTED_PROXY_HOPS: '1' }))

      // WHEN: 30 requests arrive with no X-Forwarded-For, each naming a
      // different client in X-Real-IP or CF-Connecting-IP
      const spent = await spendCeiling(request, (i): Readonly<Record<string, string>> =>
        i % 2 === 0
          ? { 'X-Real-IP': `203.0.113.${i + 1}` }
          : { 'CF-Connecting-IP': `198.51.100.${i + 1}` }
      )

      // THEN: none of them is refused, the directory answers each itself
      expect(spent).toEqual(Array.from({ length: TEST_CEILING }, () => 401))

      // WHEN: a 31st names yet another client in X-Real-IP
      const probe = await request.get('/api/users/directory', {
        headers: { 'X-Real-IP': '203.0.113.200' },
      })

      // THEN: it is refused: all 31 were counted on the connection's address
      await expectRateLimitedRefusal(probe)
    }
  )

  test(
    'API-SECURITY-CLIENT-ADDRESS-002: with two declared proxies and a one-entry X-Forwarded-For, the connection address counts',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: two declared proxies (a CDN in front of the operator's own) and
      // a ceiling of 30
      await startServerWithSchema(DIRECTORY_APP, ceilingBoot({ TRUSTED_PROXY_HOPS: '2' }))

      // WHEN: 30 requests arrive whose X-Forwarded-For holds a single entry,
      // fewer than the two hops declared, each with a different X-Real-IP
      await spendCeiling(request, (i) => ({
        'X-Forwarded-For': '198.51.100.30',
        'X-Real-IP': `203.0.113.${i + 1}`,
      }))

      // THEN: a 31st of the same shape is refused: none of them reached the
      // proxies the operator declared, so each was counted on the connection
      await expectRateLimitedRefusal(
        await request.get('/api/users/directory', {
          headers: { 'X-Forwarded-For': '198.51.100.30', 'X-Real-IP': '203.0.113.201' },
        })
      )
    }
  )

  test(
    'API-SECURITY-CLIENT-ADDRESS-003: the header TRUSTED_CLIENT_IP_HEADER names is the address, in place of X-Forwarded-For',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: Cloudflare straight in front of the app: one declared proxy,
      // CF-Connecting-IP named, and a ceiling of 30
      await startServerWithSchema(
        DIRECTORY_APP,
        ceilingBoot({ TRUSTED_PROXY_HOPS: '1', TRUSTED_CLIENT_IP_HEADER: 'CF-Connecting-IP' })
      )

      // WHEN: one visitor's 30 requests carry her fixed CF-Connecting-IP and an
      // X-Forwarded-For whose last entry changes every time
      const visitor = '198.51.100.40'
      await spendCeiling(request, (i) => ({
        'CF-Connecting-IP': visitor,
        'X-Forwarded-For': `203.0.113.${i + 1}`,
      }))

      // THEN: her 31st is refused, whatever X-Forwarded-For says
      await expectRateLimitedRefusal(
        await request.get('/api/users/directory', {
          headers: { 'CF-Connecting-IP': visitor, 'X-Forwarded-For': '203.0.113.202' },
        })
      )

      // WHEN: another visitor behind the same proxy calls the same route
      const other = await request.get('/api/users/directory', {
        headers: { 'CF-Connecting-IP': '198.51.100.41', 'X-Forwarded-For': '203.0.113.202' },
      })

      // THEN: she reaches the route, which answers 401 itself
      expect(other.status()).toBe(401)
    }
  )

  test(
    'API-SECURITY-CLIENT-ADDRESS-004: a named header that is missing, a list or not an address leaves the connection address',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: one declared proxy, CF-Connecting-IP named, a ceiling of 30
      await startServerWithSchema(
        DIRECTORY_APP,
        ceilingBoot({ TRUSTED_PROXY_HOPS: '1', TRUSTED_CLIENT_IP_HEADER: 'CF-Connecting-IP' })
      )

      // WHEN: 30 requests carry a different X-Forwarded-For each and, in turn,
      // no CF-Connecting-IP, a CF-Connecting-IP holding two addresses, and one
      // holding a word
      const unusable: readonly Readonly<Record<string, string>>[] = [
        {},
        { 'CF-Connecting-IP': '198.51.100.50, 198.51.100.51' },
        { 'CF-Connecting-IP': 'unknown' },
      ]
      await spendCeiling(request, (i) => ({
        ...unusable[i % unusable.length],
        'X-Forwarded-For': `203.0.113.${i + 1}`,
      }))

      // THEN: a 31st with no CF-Connecting-IP is refused: every one of them
      // was counted on the connection, and X-Forwarded-For was never read
      await expectRateLimitedRefusal(
        await request.get('/api/users/directory', {
          headers: { 'X-Forwarded-For': '203.0.113.203' },
        })
      )
    }
  )

  test(
    'API-SECURITY-CLIENT-ADDRESS-005: TRUSTED_CLIENT_IP_HEADER refuses to start without a declared proxy or with a value that is not one header',
    { tag: ['@spec', '@domain:security'] },
    async ({ startServerWithSchema }) => {
      // GIVEN / WHEN: a header named with no proxy declared
      const withoutProxy = await bootRefusal(
        startServerWithSchema(DIRECTORY_APP, {
          env: { TRUSTED_CLIENT_IP_HEADER: 'CF-Connecting-IP' },
        })
      )

      // THEN: the server refuses to start, naming both variables
      expect(withoutProxy).toMatch(/TRUSTED_CLIENT_IP_HEADER is set but TRUSTED_PROXY_HOPS is not/)

      // WHEN: the value is not one header name, then names X-Forwarded-For,
      // then Forwarded, each behind a declared proxy
      for (const value of ['X Real IP', 'X-Forwarded-For', 'Forwarded']) {
        const refusal = await bootRefusal(
          startServerWithSchema(DIRECTORY_APP, {
            env: { TRUSTED_PROXY_HOPS: '1', TRUSTED_CLIENT_IP_HEADER: value },
          })
        )

        // THEN: each refuses to start, naming the variable and the value
        expect(refusal).toContain('TRUSTED_CLIENT_IP_HEADER')
        expect(refusal).toContain(`"${value}"`)
      }

      // WHEN: a valid header is named behind a declared proxy
      const accepted = await bootRefusal(
        startServerWithSchema(DIRECTORY_APP, {
          env: { TRUSTED_PROXY_HOPS: '1', TRUSTED_CLIENT_IP_HEADER: 'X-Real-IP' },
        })
      )

      // THEN: the server starts: the refusals are about the values, not the variable
      expect(accepted).toBeUndefined()
    }
  )

  test(
    'API-SECURITY-CLIENT-ADDRESS-006: a declared proxy sending only X-Real-IP is named once in the log, with the variable to set',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema, serverOutput }) => {
      // GIVEN: one declared proxy and no header named: the setup of an nginx
      // that sets X-Real-IP and does not append to X-Forwarded-For
      await startServerWithSchema(DIRECTORY_APP, { env: { TRUSTED_PROXY_HOPS: '1' } })

      // WHEN: three requests arrive carrying X-Real-IP and no X-Forwarded-For
      for (const client of ['203.0.113.11', '203.0.113.12', '203.0.113.13']) {
        await request.get('/api/users/directory', { headers: { 'X-Real-IP': client } })
      }

      // THEN: the log holds exactly one line telling the operator what to set
      await expect
        .poll(
          () =>
            serverOutput()
              .split('\n')
              .filter((line) => line.includes('TRUSTED_CLIENT_IP_HEADER=X-Real-IP')).length,
          { timeout: 5000 }
        )
        .toBe(1)
    }
  )

  test(
    'API-SECURITY-CLIENT-ADDRESS-007: a forwarded value that is not an address is not believed',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: one declared proxy and a ceiling of 30
      await startServerWithSchema(DIRECTORY_APP, ceilingBoot({ TRUSTED_PROXY_HOPS: '1' }))

      // WHEN: 30 requests arrive whose X-Forwarded-For ends, in turn, in a host
      // name, an address with a zone id, and the word unknown
      await spendCeiling(request, (i) => ({
        'X-Forwarded-For': [`desk-${i}.harbour.example`, `fe80::${i + 1}%eth0`, 'unknown'][i % 3]!,
      }))

      // THEN: a 31st ending in yet another host name is refused: none of the
      // values was an address, so each request was counted on the connection
      await expectRateLimitedRefusal(
        await request.get('/api/users/directory', {
          headers: { 'X-Forwarded-For': 'desk-99.harbour.example' },
        })
      )
    }
  )

  test(
    'API-SECURITY-CLIENT-ADDRESS-008: an address written with a port or in brackets is the address itself',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: one declared proxy and a ceiling of 30
      await startServerWithSchema(DIRECTORY_APP, ceilingBoot({ TRUSTED_PROXY_HOPS: '1' }))

      // WHEN: one client's 30 requests arrive from a different source port each
      await spendCeiling(request, (i) => ({ 'X-Forwarded-For': `198.51.100.7:${51_000 + i}` }))

      // THEN: her 31st, from yet another port, is refused: one address
      await expectRateLimitedRefusal(
        await request.get('/api/users/directory', {
          headers: { 'X-Forwarded-For': '198.51.100.7:51999' },
        })
      )

      // WHEN: another client's 30 requests write her IPv6 address in brackets
      // with a port
      await spendCeiling(request, () => ({ 'X-Forwarded-For': '[2001:db8::7]:443' }))

      // THEN: her 31st, written bare, is refused: the same address
      await expectRateLimitedRefusal(
        await request.get('/api/users/directory', {
          headers: { 'X-Forwarded-For': '2001:db8::7' },
        })
      )
    }
  )

  test(
    'API-SECURITY-CLIENT-ADDRESS-009: with no proxy declared, a new session records the connection address',
    { tag: ['@spec', '@domain:security'] },
    async ({ request, startServerWithSchema, signUp }) => {
      // GIVEN: no proxy declared, and an account
      await startServerWithSchema(DIRECTORY_APP)
      await signUp({
        email: 'ines.marchal@harbour.example',
        password: 'Quay-Lantern-2026!',
        name: 'Ines Marchal',
      })

      // WHEN: she signs in with a request carrying an X-Forwarded-For. The
      // header is the subject of the criterion, which is why the sign-in is a
      // request of its own rather than the signIn fixture
      const signIn = await request.post('/api/auth/sign-in/email', {
        headers: { 'X-Forwarded-For': '203.0.113.50' },
        data: { email: 'ines.marchal@harbour.example', password: 'Quay-Lantern-2026!' },
      })
      expect(signIn.status()).toBe(200)

      // THEN: every session of her account records the connection's address,
      // and none the value the header carried
      const sessions = await request.get('/api/auth/list-sessions')
      expect(sessions.status()).toBe(200)
      const rows = (await sessions.json()) as readonly { readonly ipAddress?: string | null }[]
      expect(rows.length).toBeGreaterThanOrEqual(1)
      for (const row of rows) {
        expect(row.ipAddress).not.toBe('203.0.113.50')
        expect(LOCAL_PEER).toContain(row.ipAddress)
      }
    }
  )

  test(
    'API-SECURITY-CLIENT-ADDRESS-010: with no proxy declared, requests that carry a body are counted on their own connection address, so two clients posting from two addresses each keep their own budget',
    { tag: ['@spec', '@domain:security'] },
    async ({ startServerWithSchema }) => {
      test.setTimeout(90_000)
      // GIVEN: no proxy declared, a ceiling of 30, and a server listening on
      // every IPv4 address of the machine, so one client reaches it over the
      // loopback (127.0.0.1) and another over the machine's own network
      // address. The machine running this has one, as any host on a network does.
      const { url } = await startServerWithSchema(DIRECTORY_APP, {
        ...ceilingBoot({}),
        env: { ...ceilingBoot({}).env, SOVRIUM_BIND_HOST: '0.0.0.0' },
        mode: 'spawn',
      })
      const { port } = new URL(url)
      // The first network address a client here can reach: a host filter may
      // drop a connect to the machine's own public address (see the fixture)
      const reachable = await reachableNetworkAddress(Number(port))
      // Where no second address of this machine answers (a CI job confined by
      // its host filter), the case is skipped visibly: the listener's unit test
      // proves two peers keep two keys below the socket
      test.skip(reachable.address === undefined, unreachableReason(reachable.tried))
      const networkAddress = reachable.address ?? ''
      const postFrom = (host: string): Promise<number> =>
        fetch(`http://${host}:${port}/api/users/directory`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ search: 'harbour' }),
        }).then((response) => response.status)

      // WHEN: the first client sends 30 requests with a body, over the loopback
      const spent: number[] = []
      for (let i = 0; i < TEST_CEILING; i++) spent.push(await postFrom('127.0.0.1'))
      expect(spent.filter((status) => status === 429)).toEqual([])

      // THEN (control): its 31st is refused, so the ceiling does count these
      // requests, on the address they came from
      expect(await postFrom('127.0.0.1')).toBe(429)

      // WHEN: a second client, at the machine's network address, sends its
      // first request with a body
      // THEN: it is answered, not refused: its address is its own, not the
      // first client's, nor a constant every body-carrying request shares
      expect(await postFrom(networkAddress)).not.toBe(429)
    }
  )

  test(
    'API-SECURITY-CLIENT-ADDRESS-REGRESSION: the client address comes only from the header the operator proxy writes',
    { tag: ['@regression', '@domain:security'] },
    async ({ request, startServerWithSchema, serverOutput, signUp }) => {
      test.setTimeout(90_000)

      // Boot A: one declared proxy, no header named. 008 spends addresses of
      // its own first, then 006 and 001 count on the connection.
      await startServerWithSchema(DIRECTORY_APP, ceilingBoot({ TRUSTED_PROXY_HOPS: '1' }))

      await test.step('API-SECURITY-CLIENT-ADDRESS-008: a port or brackets do not make another address', async () => {
        await spendCeiling(request, (i) => ({ 'X-Forwarded-For': `198.51.100.7:${51_000 + i}` }))
        await expectRateLimitedRefusal(
          await request.get('/api/users/directory', {
            headers: { 'X-Forwarded-For': '198.51.100.7:51999' },
          })
        )
        await spendCeiling(request, () => ({ 'X-Forwarded-For': '[2001:db8::7]:443' }))
        await expectRateLimitedRefusal(
          await request.get('/api/users/directory', {
            headers: { 'X-Forwarded-For': '2001:db8::7' },
          })
        )
      })

      await test.step('API-SECURITY-CLIENT-ADDRESS-006: X-Real-IP with a short chain is named once in the log', async () => {
        for (const client of ['203.0.113.11', '203.0.113.12', '203.0.113.13']) {
          await request.get('/api/users/directory', { headers: { 'X-Real-IP': client } })
        }
        await expect
          .poll(
            () =>
              serverOutput()
                .split('\n')
                .filter((line) => line.includes('TRUSTED_CLIENT_IP_HEADER=X-Real-IP')).length,
            { timeout: 5000 }
          )
          .toBe(1)
      })

      await test.step('API-SECURITY-CLIENT-ADDRESS-001: X-Real-IP and CF-Connecting-IP are not read without a named header', async () => {
        // The three requests of 006 already count on the connection, so the
        // ceiling is reached before the 31st; the 31st is what is judged.
        await spendCeiling(request, (i): Readonly<Record<string, string>> =>
          i % 2 === 0
            ? { 'X-Real-IP': `203.0.113.${i + 1}` }
            : { 'CF-Connecting-IP': `198.51.100.${i + 1}` }
        )
        await expectRateLimitedRefusal(
          await request.get('/api/users/directory', {
            headers: { 'X-Real-IP': '203.0.113.200' },
          })
        )
      })

      await test.step('API-SECURITY-CLIENT-ADDRESS-007: a value that is not an address is not believed', async () => {
        // Same config, re-booted: the connection's budget, spent by 001, must
        // start empty for this criterion to count anything.
        await startServerWithSchema(DIRECTORY_APP, ceilingBoot({ TRUSTED_PROXY_HOPS: '1' }))
        await spendCeiling(request, (i) => ({
          'X-Forwarded-For': [`desk-${i}.harbour.example`, `fe80::${i + 1}%eth0`, 'unknown'][
            i % 3
          ]!,
        }))
        await expectRateLimitedRefusal(
          await request.get('/api/users/directory', {
            headers: { 'X-Forwarded-For': 'desk-99.harbour.example' },
          })
        )
      })

      await test.step('API-SECURITY-CLIENT-ADDRESS-002: a chain shorter than two hops counts on the connection', async () => {
        await startServerWithSchema(DIRECTORY_APP, ceilingBoot({ TRUSTED_PROXY_HOPS: '2' }))
        await spendCeiling(request, (i) => ({
          'X-Forwarded-For': '198.51.100.30',
          'X-Real-IP': `203.0.113.${i + 1}`,
        }))
        await expectRateLimitedRefusal(
          await request.get('/api/users/directory', {
            headers: { 'X-Forwarded-For': '198.51.100.30', 'X-Real-IP': '203.0.113.201' },
          })
        )
      })

      // Boot D: CF-Connecting-IP named. 003 counts on two named addresses, 004
      // on the connection, so they share one boot.
      await startServerWithSchema(
        DIRECTORY_APP,
        ceilingBoot({ TRUSTED_PROXY_HOPS: '1', TRUSTED_CLIENT_IP_HEADER: 'CF-Connecting-IP' })
      )

      await test.step('API-SECURITY-CLIENT-ADDRESS-003: the named header is the address', async () => {
        await spendCeiling(request, (i) => ({
          'CF-Connecting-IP': '198.51.100.40',
          'X-Forwarded-For': `203.0.113.${i + 1}`,
        }))
        await expectRateLimitedRefusal(
          await request.get('/api/users/directory', {
            headers: { 'CF-Connecting-IP': '198.51.100.40', 'X-Forwarded-For': '203.0.113.202' },
          })
        )
        const other = await request.get('/api/users/directory', {
          headers: { 'CF-Connecting-IP': '198.51.100.41', 'X-Forwarded-For': '203.0.113.202' },
        })
        expect(other.status()).toBe(401)
      })

      await test.step('API-SECURITY-CLIENT-ADDRESS-004: an unusable named header leaves the connection address', async () => {
        const unusable: readonly Readonly<Record<string, string>>[] = [
          {},
          { 'CF-Connecting-IP': '198.51.100.50, 198.51.100.51' },
          { 'CF-Connecting-IP': 'unknown' },
        ]
        await spendCeiling(request, (i) => ({
          ...unusable[i % unusable.length],
          'X-Forwarded-For': `203.0.113.${i + 1}`,
        }))
        await expectRateLimitedRefusal(
          await request.get('/api/users/directory', {
            headers: { 'X-Forwarded-For': '203.0.113.203' },
          })
        )
      })

      await test.step('API-SECURITY-CLIENT-ADDRESS-005: invalid TRUSTED_CLIENT_IP_HEADER settings refuse to start', async () => {
        const withoutProxy = await bootRefusal(
          startServerWithSchema(DIRECTORY_APP, {
            env: { TRUSTED_CLIENT_IP_HEADER: 'CF-Connecting-IP' },
          })
        )
        expect(withoutProxy).toMatch(
          /TRUSTED_CLIENT_IP_HEADER is set but TRUSTED_PROXY_HOPS is not/
        )
        for (const value of ['X Real IP', 'X-Forwarded-For', 'Forwarded']) {
          const refusal = await bootRefusal(
            startServerWithSchema(DIRECTORY_APP, {
              env: { TRUSTED_PROXY_HOPS: '1', TRUSTED_CLIENT_IP_HEADER: value },
            })
          )
          expect(refusal).toContain('TRUSTED_CLIENT_IP_HEADER')
          expect(refusal).toContain(`"${value}"`)
        }
      })

      await test.step('API-SECURITY-CLIENT-ADDRESS-009: with no proxy declared, a session records the connection address', async () => {
        await startServerWithSchema(DIRECTORY_APP, { freshDatabase: true })
        await signUp({
          email: 'ines.marchal@harbour.example',
          password: 'Quay-Lantern-2026!',
          name: 'Ines Marchal',
        })
        const signIn = await request.post('/api/auth/sign-in/email', {
          headers: { 'X-Forwarded-For': '203.0.113.50' },
          data: { email: 'ines.marchal@harbour.example', password: 'Quay-Lantern-2026!' },
        })
        expect(signIn.status()).toBe(200)
        const rows = (await (await request.get('/api/auth/list-sessions')).json()) as readonly {
          readonly ipAddress?: string | null
        }[]
        expect(rows.length).toBeGreaterThanOrEqual(1)
        for (const row of rows) {
          expect(row.ipAddress).not.toBe('203.0.113.50')
          expect(LOCAL_PEER).toContain(row.ipAddress)
        }
      })

      await test.step('API-SECURITY-CLIENT-ADDRESS-010: with no proxy declared, requests that carry a body are counted on their own connection address, so two clients posting from two addresses each keep their own budget', async () => {
        const { url } = await startServerWithSchema(DIRECTORY_APP, {
          ...ceilingBoot({}),
          env: { ...ceilingBoot({}).env, SOVRIUM_BIND_HOST: '0.0.0.0' },
          freshDatabase: true,
          mode: 'spawn',
        })
        const { port } = new URL(url)
        const reachable = await reachableNetworkAddress(Number(port))
        if (reachable.address === undefined) {
          // No second address answers here: say so in the report and the log,
          // and leave the proof to the listener's unit test
          const reason = `API-SECURITY-CLIENT-ADDRESS-010: ${unreachableReason(reachable.tried)}`
          test.info().annotations.push({ type: 'skipped-step', description: reason })
          console.warn(reason)
          return
        }
        const networkAddress = reachable.address
        const postFrom = (host: string): Promise<number> =>
          fetch(`http://${host}:${port}/api/users/directory`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ search: 'harbour' }),
          }).then((response) => response.status)
        const spent: number[] = []
        for (let i = 0; i < TEST_CEILING; i++) spent.push(await postFrom('127.0.0.1'))
        expect(spent.filter((status) => status === 429)).toEqual([])
        expect(await postFrom('127.0.0.1')).toBe(429)
        expect(await postFrom(networkAddress)).not.toBe(429)
      })
    }
  )
})
