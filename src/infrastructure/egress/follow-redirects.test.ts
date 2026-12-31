/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { fetchFollowingRedirects, MAX_REDIRECT_HOPS } from './follow-redirects'

/**
 * Every hop is a new decision, and these pin what a decision is.
 *
 * ## Why a real server rather than a mocked `fetch`
 *
 * `mock.module` contaminates Bun's module cache for every test file in the
 * process, so it is banned here (`docs/infrastructure/testing/bun-test.md`). The
 * behaviour under test is a conversation with an HTTP server — a `Location`
 * header, a status code, a body that must not be left dangling — so the honest
 * substitute is an HTTP server. `port: 0` keeps it hermetic and away from the
 * worktree's reserved test ports.
 *
 * ## Why the opt-out is set for most of these
 *
 * The fixture host is on `127.0.0.1`, so a same-origin hop targets loopback, which
 * the SSRF guard blocks by design. `SOVRIUM_ALLOW_PRIVATE_OUTBOUND=1` is the same
 * switch the E2E harness sets for the same reason, and the block that asserts the
 * guard still fires on a hop turns it back off.
 */
const ORIGINAL_OPT_OUT = process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND
const ORIGINAL_INSECURE = process.env.SOVRIUM_ALLOW_INSECURE

const restoreOptOut = () => {
  if (ORIGINAL_OPT_OUT === undefined) delete process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND
  else process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND = ORIGINAL_OPT_OUT
  if (ORIGINAL_INSECURE === undefined) delete process.env.SOVRIUM_ALLOW_INSECURE
  else process.env.SOVRIUM_ALLOW_INSECURE = ORIGINAL_INSECURE
}

const TIMEOUT_MS = 5000

/** A name only the test resolver knows (`SOVRIUM_TEST_RESOLVE_HOST`), answered with loopback. */
const RESOLVED_PRIVATE_HOST = 'intranet-config.test'
const ORIGINAL_RESOLVE_HINT = process.env.SOVRIUM_TEST_RESOLVE_HOST

/** The document at the end of every chain that is allowed to finish. */
const PAYLOAD = 'name: arrived\n'

/**
 * A host serving: an N-hop same-origin chain, a relative single hop, a scheme
 * downgrade to a public host, a 302 with no `Location`, and the payload.
 *
 * `served` counts requests, which is the only way to see that a refused chain
 * stopped asking rather than merely reported at the end.
 */
const startHost = (): {
  readonly stop: () => void
  readonly origin: string
  readonly served: () => number
} => {
  const state = { count: 0 }
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch(request) {
      state.count += 1
      const path = new URL(request.url).pathname

      const hop = /^\/hop\/(\d+)$/.exec(path)
      if (hop) {
        const index = Number(hop[1])
        return index >= 12
          ? new Response(PAYLOAD)
          : new Response(null, { status: 302, headers: { Location: `/hop/${index + 1}` } })
      }
      if (path === '/relative') {
        return new Response(null, { status: 302, headers: { Location: 'arrived' } })
      }
      if (path === '/downgrade') {
        return new Response(null, {
          status: 302,
          headers: { Location: 'http://redirect-target.example/arrived' },
        })
      }
      if (path === '/to-name') {
        // A public-looking NAME the test resolver answers with loopback.
        const { port } = new URL(request.url)
        return new Response(null, {
          status: 302,
          headers: { Location: `https://${RESOLVED_PRIVATE_HOST}:${port}/arrived` },
        })
      }
      if (path === '/no-location') return new Response(null, { status: 302 })
      if (path === '/not-a-url') {
        return new Response(null, { status: 302, headers: { Location: 'http://[' } })
      }
      if (path === '/arrived') return new Response(PAYLOAD)
      return new Response('nope', { status: 404 })
    },
  })
  return {
    stop: () => server.stop(true),
    origin: `http://127.0.0.1:${String(server.port)}`,
    served: () => state.count,
  }
}

describe('fetchFollowingRedirects (private hops permitted)', () => {
  beforeAll(() => {
    process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND = '1'
    delete process.env.SOVRIUM_ALLOW_INSECURE
  })
  afterAll(restoreOptOut)

  test('returns a non-redirect response untouched, having made one request', async () => {
    const host = startHost()
    try {
      const result = await fetchFollowingRedirects(new URL(`${host.origin}/arrived`), TIMEOUT_MS)

      expect(result.ok).toBe(true)
      if (!result.ok) return
      expect(await result.response.text()).toBe(PAYLOAD)
      expect(result.finalUrl).toBe(`${host.origin}/arrived`)
      expect(host.served()).toBe(1)
    } finally {
      host.stop()
    }
  })

  test('follows a hop and reports the URL it ended at, not the one it started from', async () => {
    // The control for every refusal below: redirects are FOLLOWED.
    // `raw.githubusercontent.com` answers a 302, so refusing them all would break
    // every published gallery link.
    const host = startHost()
    try {
      const result = await fetchFollowingRedirects(new URL(`${host.origin}/relative`), TIMEOUT_MS)

      expect(result.ok).toBe(true)
      if (!result.ok) return
      expect(await result.response.text()).toBe(PAYLOAD)
      // AND a RELATIVE `Location` resolved against the URL it came from, which is
      // what most hosts actually send.
      expect(result.finalUrl).toBe(`${host.origin}/arrived`)
    } finally {
      host.stop()
    }
  })

  test(`refuses past ${String(MAX_REDIRECT_HOPS)} hops, and stops asking`, async () => {
    const host = startHost()
    try {
      const result = await fetchFollowingRedirects(new URL(`${host.origin}/hop/0`), TIMEOUT_MS)

      expect(result.ok).toBe(false)
      if (result.ok) return
      expect(result.reason).toBe('too-many-hops')
      // Named, so an operator whose legitimate link redirects twice can tell this
      // apart from a dead host.
      expect(result.message).toMatch(/redirect/i)

      // The count is the point: an unbounded follow is a loop amplifier the
      // publisher aims, so the refusal has to stop the traffic and not merely
      // report on it afterwards. One initial request plus the cap.
      expect(host.served()).toBe(MAX_REDIRECT_HOPS + 1)
    } finally {
      host.stop()
    }
  })

  test('refuses a hop that downgrades to http on a host nobody chose', async () => {
    // The entry point here is itself plain http on loopback and permitted. The hop
    // is http on a PUBLIC host, which the relaxation does not cover — so the flag
    // being set is not what decides this.
    const host = startHost()
    try {
      const result = await fetchFollowingRedirects(new URL(`${host.origin}/downgrade`), TIMEOUT_MS)

      expect(result.ok).toBe(false)
      if (result.ok) return
      expect(result.reason).toBe('insecure-scheme')
      expect(result.message).toMatch(/https/i)
      // The hop is named. Which host the document would have come from is the
      // actionable fact, and it is the publisher's choice rather than the caller's.
      expect(result.message).toContain('redirect-target.example')
      // And it was never requested.
      expect(host.served()).toBe(1)
    } finally {
      host.stop()
    }
  })

  test('refuses a 3xx that carries nowhere to go', async () => {
    const host = startHost()
    try {
      const result = await fetchFollowingRedirects(
        new URL(`${host.origin}/no-location`),
        TIMEOUT_MS
      )

      expect(result.ok).toBe(false)
      if (result.ok) return
      expect(result.reason).toBe('missing-location')
    } finally {
      host.stop()
    }
  })

  test('refuses a Location that is not a URL, rather than throwing', async () => {
    const host = startHost()
    try {
      const result = await fetchFollowingRedirects(new URL(`${host.origin}/not-a-url`), TIMEOUT_MS)

      expect(result.ok).toBe(false)
      if (result.ok) return
      expect(result.reason).toBe('missing-location')
    } finally {
      host.stop()
    }
  })
})

describe('fetchFollowingRedirects (private hops permitted by the value `true`)', () => {
  beforeAll(() => {
    process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND = 'true'
    delete process.env.SOVRIUM_ALLOW_INSECURE
  })
  afterAll(restoreOptOut)

  test('reads the flag the way the boot check does, so `true` permits a plain-http private hop', async () => {
    // The guard and the hop's scheme rule must agree on what the flag means: a
    // value the server accepts at boot that the scheme rule read as unset would
    // pass the address check and then refuse the same hop as `insecure-scheme`.
    const host = startHost()
    try {
      const result = await fetchFollowingRedirects(new URL(`${host.origin}/relative`), TIMEOUT_MS)

      expect(result.ok).toBe(true)
      if (!result.ok) return
      expect(await result.response.text()).toBe(PAYLOAD)
      expect(host.served()).toBe(2)
    } finally {
      host.stop()
    }
  })
})

describe('fetchFollowingRedirects (SSRF enforced)', () => {
  beforeAll(() => {
    delete process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND
    delete process.env.SOVRIUM_ALLOW_INSECURE
  })
  afterAll(restoreOptOut)

  test('re-applies the guard to a hop, which is what the entry-point check cannot do', async () => {
    // A hop is judged like the first URL: a public host may redirect to loopback
    // or to cloud metadata. Here the hop is same-origin loopback and the opt-out
    // is off, so the guard must decline it.
    const host = startHost()
    try {
      const result = await fetchFollowingRedirects(new URL(`${host.origin}/relative`), TIMEOUT_MS)

      expect(result.ok).toBe(false)
      if (result.ok) return
      expect(result.reason).toBe('blocked-host')
      expect(result.message).toMatch(/localhost|private|loopback/i)
      expect(result.message).toMatch(/redirect/i)
      expect(host.served()).toBe(1)
    } finally {
      host.stop()
    }
  })
})

describe('fetchFollowingRedirects (a name that resolves to a private address)', () => {
  beforeAll(() => {
    delete process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND
    delete process.env.SOVRIUM_ALLOW_INSECURE
    process.env.SOVRIUM_TEST_RESOLVE_HOST = `${RESOLVED_PRIVATE_HOST}=127.0.0.1`
  })
  afterAll(() => {
    restoreOptOut()
    if (ORIGINAL_RESOLVE_HINT === undefined) delete process.env.SOVRIUM_TEST_RESOLVE_HOST
    else process.env.SOVRIUM_TEST_RESOLVE_HOST = ORIGINAL_RESOLVE_HINT
  })

  test('refuses a hop whose name spells nothing private but resolves to loopback', async () => {
    // The spelling check passes `https://intranet-config.test/…`; only asking the
    // resolver shows it points at 127.0.0.1. The hop is refused before any
    // connection, so the host counts the first request only.
    const host = startHost()
    try {
      const result = await fetchFollowingRedirects(new URL(`${host.origin}/to-name`), TIMEOUT_MS)

      expect(result.ok).toBe(false)
      if (result.ok) return
      expect(result.reason).toBe('private-host')
      expect(result.message).toMatch(/redirect/i)
      expect(result.message).toContain(RESOLVED_PRIVATE_HOST)
      expect(result.message).toContain('SOVRIUM_ALLOW_PRIVATE_OUTBOUND')
      expect(host.served()).toBe(1)
    } finally {
      host.stop()
    }
  })

  test('refuses the first address the same way, before any request', async () => {
    const result = await fetchFollowingRedirects(
      new URL(`https://${RESOLVED_PRIVATE_HOST}/app.yaml`),
      TIMEOUT_MS
    )

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.reason).toBe('private-host')
    expect(result.message).not.toMatch(/redirected/i)
  })
})
