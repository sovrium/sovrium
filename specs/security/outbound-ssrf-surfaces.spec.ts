/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createServer as createTcpServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { COMPANY_LOOKUP_TOOL, startFakeMcpServer } from '@/specs/fixtures/mcp-fake-server'
import { bootRefusal, expectFlagRefusal } from '@/specs/fixtures/posture-flags'
import type { MockServer } from '@/specs/fixtures/mock-server'
import type { APIRequestContext } from '@playwright/test'

// Stays on the spawned server: an environment variable it sets per boot (office, storage, pause or provider) does not reach the in-process server's module state.

/**
 * E2E specs for the outbound-URL surfaces: webhooks, the AI base URL, and
 * image-transform-from-URL.
 *
 * User Story: US-SECURITY-OUTBOUND-SSRF-SURFACES
 *
 * Source: src/infrastructure/egress/validate-outbound-url.ts (`validateOutboundUrl`),
 *         src/application/use-cases/automations/action-handlers/webhook.ts:152,
 *         src/infrastructure/webhooks/dispatcher.ts:53,
 *         src/infrastructure/ai/ai-service-live.ts (its address is the operator's; see -004),
 *         src/application/use-cases/automations/action-handlers/file/advanced.ts:216-247
 *
 * ──────────────────────────────────────────────────────────────────────────
 * WHAT THIS FILE COVERS
 * ──────────────────────────────────────────────────────────────────────────
 * `validateOutboundUrl` is proven for the `$ref` schema load in
 * `remote-schema-ssrf.spec.ts` and for file actions in
 * `file-action-ssrf.spec.ts`. This file covers the other surfaces that accept
 * an address.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * ORACLE DESIGN — assert the REQUEST WAS NOT MADE, not the error string
 * ──────────────────────────────────────────────────────────────────────────
 * An error message is a weak oracle here: an unguarded fetch at a bogus target
 * ALSO errors, just later and for a different reason, so a message-only
 * assertion cannot tell "refused to connect" from "connected and got
 * nonsense". That distinction is the entire security property.
 *
 * So the blocked targets point at the in-process MOCK SERVER on loopback —
 * itself a blocked address class — and the oracle is
 * `mockServer.getApiRequests()`: the sink must have recorded NOTHING on the
 * spec's unique path. Each blocked spec is paired with a PERMITTED twin that
 * differs only in whether the global opt-out is blanked, and that twin asserts
 * the sink DID record the request. Same URL, same automation, opposite env,
 * opposite outcome — so an absence means refusal and not a broken sink.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * HARNESS NOTE — the vacuity trap in this suite
 * ──────────────────────────────────────────────────────────────────────────
 * `specs/global-setup.ts:366` sets `SOVRIUM_ALLOW_PRIVATE_OUTBOUND='1'` so the
 * webhook/http/upload suites can reach loopback helpers. Every BLOCKING spec
 * below therefore spawns its server with that flag EXPLICITLY BLANKED
 * (`{ env: { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '' } }`), which the server fixture
 * applies AFTER the inherited parent env. Omitting it would leave enforcement
 * relaxed and every assertion below would pass without testing anything.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * THE THREE SURFACES
 * ──────────────────────────────────────────────────────────────────────────
 * -001 / -002 / -003 (webhooks): guarded by `validateOutboundUrl`. The oracle is the request
 * itself: a refusal and a transport error both read as a failure.
 *
 * -004 (AI base URL): AppSchema refuses a `baseUrl` prop on the ai actions, so
 * nothing derived from a request reaches the AI fetch target. The spec pins the
 * config refusal.
 *
 * -005 (image transform): `file/transformImage` resolves `source` through
 * STORAGE, never the network. The spec turns that structural property into a
 * checked invariant.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * -007 TO -012 — THE GUARD ITSELF
 * ──────────────────────────────────────────────────────────────────────────
 * The specs above prove each surface CALLS the guard. These prove what the
 * guard holds once called:
 *
 *   -007  an IPv4-mapped IPv6 literal is judged as the address it carries;
 *   -008  the http action judges a redirect as it judges the first address;
 *   -009  … and so does an outgoing table webhook;
 *   -010  … and a connection operation;
 *   -011  a carrier-grade NAT literal (`100.64.0.0/10`) is private;
 *   -012  a response body is read up to the 64 KiB cap and no further.
 *
 * THE PUBLIC-LOOKING FIRST HOP. A redirect spec needs a first URL the guard
 * ACCEPTS that still lands on the loopback mock. Every literal address a test
 * machine can reach is private, so the first hop is a NAME, and since -013 a
 * `.localhost` name is refused like `localhost` itself. The first hop is
 * therefore `partner-hop.example` — RFC 2606 reserves `.example`, so it never
 * resolves anywhere — and the server under test is booted with `HTTP_PROXY`
 * pointing at the mock server (`enforcedBehindPartnerHop`). Bun's fetch sends
 * a request for any name to that proxy, the mock answers it from the path, and
 * `NO_PROXY` keeps every loopback address direct, so the redirect's
 * `Location: http://127.0.0.1:…` is judged by the guard as itself and the
 * mock's own storage, mail and AI neighbours are reached as before. Nothing
 * depends on a hosts file or a DNS server, on macOS or on the CI runner.
 *
 * Every redirect spec asserts the first hop WAS reached, so a proxy the
 * server stopped honouring reddens the control instead of turning the spec
 * vacuous.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * -013 — A `.localhost` NAME IS LOOPBACK
 * ──────────────────────────────────────────────────────────────────────────
 * RFC 6761 reserves the whole `.localhost` zone for loopback, and a resolver may answer
 * `anything.localhost` with 127.0.0.1. -013 holds that any name equal to `localhost` or ending in
 * `.localhost`, in any case and with a trailing dot, is refused as `localhost`, as a first URL and
 * as a redirect hop. Its control proves the very same URL reaches the mock when the opt-out relaxes
 * the guard, so on this machine the name really does land on loopback.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * -015 TO -020 — A NAME IS JUDGED BY WHAT IT RESOLVES TO
 * ──────────────────────────────────────────────────────────────────────────
 * Every spec above judges an address by how it is SPELLED. A name that spells
 * nothing private — `intranet.example.com` — still reaches a private address
 * when the resolver answers one. -015 to -019 hold that every surface asks the resolver: a name
 * that resolves to loopback is refused as a first URL (http action, webhook action, table webhook,
 * connection base URL and token endpoint) and as a redirect hop.
 *
 * THE RESOLVER STUB. A spec cannot rely on public DNS or on a hosts file, so
 * the server under test is started with `SOVRIUM_TEST_RESOLVE_HOST` set to
 * `billing-sidecar.test=127.0.0.1`: the engine's own resolver answers that
 * name with that address and asks the machine for every other name. The hint
 * is honoured only while the deployment's address is loopback; -020 holds
 * that a public `BASE_URL` makes the engine ignore it.
 *
 * THE PROXY, AGAIN. On its own the stubbed name would make a missing guard
 * look like a refusal — Bun's fetch asks the machine, which does not know
 * `billing-sidecar.test`, and the request fails without leaving. So these
 * servers also send every name through the mock server as an HTTP proxy
 * (`resolvingToLoopback`): a request the guard wrongly lets through is
 * delivered and COUNTED, and the oracle is again the sink's request count.
 * -015's control sets the opt-out on the very same server and the same name
 * reaches the sink.
 */

const SSRF_BLOCK_RE =
  /blocked|not allowed|private|loopback|link.?local|ssrf|outbound|invalid_outbound_url/i

/** Cloud-metadata link-local (AWS/GCP/Azure IMDS) — the canonical SSRF target. */
const METADATA_URL = 'http://169.254.169.254/latest/meta-data/'
/** RFC1918 private host. */
const RFC1918_URL = 'http://10.0.0.1/internal'

const webhookAutomation = (name: string) => ({
  name,
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    {
      name: 'callOut',
      type: 'webhook' as const,
      operator: 'send' as const,
      props: { url: '{{trigger.data.url}}', method: 'POST' as const, body: { probe: 'ssrf' } },
    },
  ],
})

/**
 * The ERRORS of the run a webhook call started, as text: the run's own and each
 * step's. A webhook's answer is the run's id and status only, so the guard's
 * refusal is read off the run's history by the signed-in admin.
 *
 * Errors only, never the whole run: the run also carries the automation's name
 * and the trigger's body, and an automation named `ssrf-…` would match `SSRF_BLOCK_RE` by its NAME
 * whatever the step reported.
 */
const runText = async (
  request: APIRequestContext,
  response: { json: () => Promise<unknown> }
): Promise<string> => {
  const { id } = (await response.json()) as { readonly id: string }
  const run = await request.get(`/api/automations/runs/${id}`)
  expect(run.status()).toBe(200)
  const { error, steps } = (await run.json()) as {
    readonly error?: string | null
    readonly steps?: ReadonlyArray<{ readonly error?: string | null }>
  }
  return JSON.stringify({ error, steps: (steps ?? []).map((step) => step.error) })
}

/** The SSRF opt-out blanked, so the guard is ON for this server (see the harness note). */
const ENFORCED = { env: { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '' } } as const

/** A name the guard accepts that reaches the mock only through the proxy — see "THE PUBLIC-LOOKING FIRST HOP". */
const PUBLIC_LOOKING_HOST = 'partner-hop.example'

/** Every loopback spelling the server reaches directly, never through the proxy. */
const DIRECT_HOSTS = 'localhost,127.0.0.1,::1'

/**
 * The guard ON, and every request for a NAME sent through the mock server as
 * an HTTP proxy, so `partner-hop.example` lands on the mock without a hosts
 * file or a DNS server.
 */
const enforcedBehindPartnerHop = (mockServer: MockServer) => {
  const proxy = new URL(mockServer.getApiUrl('')).origin
  return {
    env: {
      ...ENFORCED.env,
      HTTP_PROXY: proxy,
      http_proxy: proxy,
      NO_PROXY: DIRECT_HOSTS,
      no_proxy: DIRECT_HOSTS,
    },
  }
}

/** The mock server's own URL, its loopback literal rewritten to the public-looking name. */
const viaPublicLookingHost = (url: string): string =>
  url.replace('://127.0.0.1:', `://${PUBLIC_LOOKING_HOST}:`)

/** The mock server's own URL, its host written as an IPv4-mapped IPv6 literal. */
const viaIpv4MappedLiteral = (url: string): string =>
  url.replace('://127.0.0.1:', '://[::ffff:127.0.0.1]:')

/**
 * A name only the test resolver knows: `SOVRIUM_TEST_RESOLVE_HOST` makes it
 * resolve to the loopback address the mock server listens on. See "-015 TO
 * -020" in the header.
 */
const RESOLVED_LOOPBACK_HOST = 'billing-sidecar.test'

/** The mock server's own URL, its loopback literal rewritten to the name that resolves to it. */
const viaResolvedLoopbackHost = (url: string): string =>
  url.replace('://127.0.0.1:', `://${RESOLVED_LOOPBACK_HOST}:`)

/**
 * A name the test resolver answers with `2002:7f00:1::`, the 6to4 address
 * carrying 127.0.0.1: -037 judges it by the network it reaches.
 */
const RESOLVED_SIX_TO_FOUR_HOST = 'relay-sidecar.test'
const SIX_TO_FOUR_LOOPBACK = '2002:7f00:1::'

/**
 * The guard ON, `billing-sidecar.test` resolving to `127.0.0.1` (and
 * `relay-sidecar.test` to the 6to4 address carrying it), and every
 * request for a NAME sent through the mock server as an HTTP proxy. The proxy
 * is what lets a request the guard wrongly lets through still arrive at the
 * mock — and be counted — without a hosts file: without it the name would fail
 * at the machine's own resolver, and a missing guard would look like a
 * refusal. `relaxed: true` sets the opt-out with everything else unchanged,
 * which is each spec's control.
 */
const resolvingToLoopback = (
  mockServer: MockServer,
  options: { readonly relaxed?: boolean } = {}
) => ({
  env: {
    ...enforcedBehindPartnerHop(mockServer).env,
    SOVRIUM_TEST_RESOLVE_HOST: `${RESOLVED_LOOPBACK_HOST}=127.0.0.1,${RESOLVED_SIX_TO_FOUR_HOST}=${SIX_TO_FOUR_LOOPBACK}`,
    ...(options.relaxed === true ? { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1' } : {}),
  },
})

/**
 * A ledger service on the operator's own network: a NAME the test resolver
 * answers with an RFC 1918 address, the way a hosting platform's internal DNS
 * answers an app's public name with `10.x`. Requests for it leave through the
 * mock server acting as a proxy, so one the guard wrongly lets through is
 * delivered and counted (-022 to -026).
 */
const PRIVATE_LEDGER_HOST = 'ledger-sidecar.test'

/** A second private name, never listed: where a listed host's redirect points. */
const PRIVATE_PAYROLL_HOST = 'payroll-sidecar.test'

/** A name the test resolver answers with the cloud metadata address. */
const METADATA_MIRROR_HOST = 'metadata-mirror.test'

/** The mock server's own URL, its loopback literal rewritten to `host`. */
const viaHost = (url: string, host: string): string => url.replace('://127.0.0.1:', `://${host}:`)

/** The port the mock server listens on, the one every rewritten URL keeps. */
const mockPort = (mockServer: MockServer): string => new URL(mockServer.getApiUrl('')).port

/**
 * The guard ON, `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS` set to `hosts`, the
 * ledger name resolving to a private address and the metadata mirror to the
 * metadata address, and every name sent through the mock server as a proxy.
 */
const allowListed = (mockServer: MockServer, hosts: string) => ({
  env: {
    ...enforcedBehindPartnerHop(mockServer).env,
    SOVRIUM_TEST_RESOLVE_HOST: [
      `${PRIVATE_LEDGER_HOST}=10.20.30.40`,
      `${PRIVATE_PAYROLL_HOST}=10.20.30.41`,
      `${METADATA_MIRROR_HOST}=169.254.169.254`,
    ].join(','),
    SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: hosts,
  },
})

/** How many requests the mock server recorded on a path. */
const hitsOn = async (mockServer: MockServer, path: string): Promise<number> =>
  (await mockServer.getApiRequests()).filter((r) => r.path.endsWith(`/${path}`)).length

/** A 302 at `from` whose Location is `to`, a full URL. */
const seedRedirect = (mockServer: MockServer, from: string, to: string): Promise<void> =>
  mockServer.seedResponse(from, { moved: true }, 302, { headers: { Location: to } })

/** A webhook-triggered automation whose one step GETs the URL it is given. */
const httpGetAutomation = (name: string, timeout?: number) => ({
  name,
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    {
      name: 'fetchUrl',
      type: 'http' as const,
      operator: 'get' as const,
      props: { url: '{{trigger.data.url}}', ...(timeout === undefined ? {} : { timeout }) },
    },
  ],
})

/** A run as its history reports it. */
interface RunDetail {
  readonly status: string
  readonly steps: ReadonlyArray<{
    readonly name: string
    readonly status: string
    readonly output?: Record<string, unknown>
    readonly error?: string
  }>
}

/** The run a trigger response started, decoded. */
const runDetail = async (
  request: APIRequestContext,
  response: { json: () => Promise<unknown> }
): Promise<RunDetail> => {
  const { id } = (await response.json()) as { readonly id: string }
  const run = await request.get(`/api/automations/runs/${id}`)
  expect(run.status()).toBe(200)
  return (await run.json()) as RunDetail
}

/** The http action's documented response-body cap (`http-webhook-actions.docs.md`). */
const RESPONSE_BODY_CAP = 65_536

/** Five MiB: the head start the endless body sends before it stops talking. */
const ENDLESS_BODY_HEAD_BYTES = 5 * 1024 * 1024

/**
 * A host whose answer never ends: status, headers and five MiB of body, then
 * silence with the connection held open. A reader that stops at the cap is
 * done after 64 KiB; a reader that waits for the whole body waits forever.
 *
 * It listens on an EPHEMERAL port on loopback rather than on the shared mock
 * server, which cannot hold a response open: an OS-assigned port cannot
 * collide with another run's servers.
 */
const startEndlessBodyHost = (): Promise<{
  readonly origin: string
  readonly abandoned: () => boolean
  readonly stop: () => Promise<void>
}> =>
  new Promise((resolve) => {
    let abandoned = false
    const server = createServer((_req, res) => {
      res.on('close', () => {
        abandoned = !res.writableEnded
      })
      res.writeHead(200, { 'Content-Type': 'text/csv', 'X-Export-Id': 'ledger-2026-q3' })
      res.write('a'.repeat(ENDLESS_BODY_HEAD_BYTES))
    })
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address !== null ? address.port : 0
      resolve({
        origin: `http://127.0.0.1:${String(port)}`,
        abandoned: () => abandoned,
        stop: () =>
          new Promise<void>((done) => {
            server.closeAllConnections()
            server.close(() => done())
          }),
      })
    })
  })

/**
 * A raw TCP listener on loopback that counts CONNECTIONS and closes each one.
 * The oracle for API-SECURITY-OUTBOUND-SSRF-014: a guard that refuses before
 * dialling leaves the count at zero, while a missing guard dials and moves it,
 * even though the TLS handshake against this listener then fails.
 */
const startConnectionCounter = async (): Promise<{
  readonly port: number
  readonly connections: () => number
  readonly close: () => Promise<void>
}> => {
  const counter = { value: 0 }
  const server = createTcpServer((socket) => {
    counter.value += 1
    socket.destroy()
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  return {
    port,
    connections: () => counter.value,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  }
}

/** An app with auth and nothing else: the MCP client status route is an admin read. */
const mcpOperatorApp = {
  name: 'atelier-shop',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
}

/**
 * Poll the MCP client status until the named server's status matches; return
 * its entry. A string is matched exactly, a pattern by `test`.
 */
const mcpServerStatus = async (
  request: APIRequestContext,
  name: string,
  status: string | RegExp
): Promise<Record<string, unknown>> => {
  let server: Record<string, unknown> | undefined
  const matches = (value: unknown): boolean =>
    typeof value === 'string' &&
    (typeof status === 'string' ? value === status : status.test(value))
  await expect
    .poll(
      async () => {
        const response = await request.get('/api/ai/mcp/client/status')
        if (response.status() !== 200) return false
        const body = (await response.json()) as { servers?: Record<string, unknown>[] }
        server = body.servers?.find((entry) => entry['name'] === name)
        return matches(server?.['status'])
      },
      { timeout: 10_000 }
    )
    .toBe(true)
  return server ?? {}
}

/**
 * A forward proxy that carries nothing: it records the request line of each
 * request it receives (an absolute URL, as a client speaking to a proxy
 * writes it) and answers 502.
 */
const startRecordingProxy = async (): Promise<{
  readonly url: string
  readonly requestLines: () => readonly string[]
  readonly close: () => Promise<void>
}> => {
  const lines: string[] = []
  const server = createServer((req, res) => {
    lines.push(`${req.method ?? ''} ${req.url ?? ''}`)
    res.writeHead(502).end()
  })
  server.on('connect', (req, socket) => {
    lines.push(`CONNECT ${req.url ?? ''}`)
    socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  return {
    url: `http://127.0.0.1:${port}`,
    requestLines: () => [...lines],
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}

test.describe('US-SECURITY-OUTBOUND-SSRF-SURFACES: webhooks, AI base URL and image transform', () => {
  test(
    'API-SECURITY-OUTBOUND-SSRF-001: a webhook action aimed at a link-local (cloud-metadata) URL is blocked, not sent',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a webhook action whose destination is templated from trigger
      // data, with SSRF enforcement ON.
      await startServerWithSchema(
        {
          name: 'ssrf-webhook-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [webhookAutomation('ssrf-webhook-metadata')],
        },
        { env: { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '' } }
      )
      await createAuthenticatedAdmin()

      // WHEN: the automation is triggered at the cloud-metadata endpoint.
      const response = await request.post('/api/automations/ssrf-webhook-metadata/webhook', {
        data: { url: METADATA_URL },
      })

      // THEN: the action reports an outbound-URL rejection rather than a
      // transport error, i.e. it never left the process.
      // The run endpoint answers 500 when an action fails, so the status is
      // asserted loosely and the RUN carries the oracle: the guard's own
      // vocabulary (`invalid_outbound_url_link-local`), which only
      // `validateOutboundUrl` produces. A transport failure would surface a
      // connect/timeout error instead.
      expect([200, 500]).toContain(response.status())
      expect(await runText(request, response)).toMatch(SSRF_BLOCK_RE)
    }
  )

  test(
    'API-SECURITY-OUTBOUND-SSRF-002: a webhook action aimed at an RFC1918 private host is blocked, not sent',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: the same automation, SSRF enforcement ON.
      await startServerWithSchema(
        {
          name: 'ssrf-webhook-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [webhookAutomation('ssrf-webhook-rfc1918')],
        },
        { env: { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '' } }
      )
      await createAuthenticatedAdmin()

      // WHEN: triggered at a private-range host.
      const response = await request.post('/api/automations/ssrf-webhook-rfc1918/webhook', {
        data: { url: RFC1918_URL },
      })

      // THEN: rejected as an outbound-URL violation.
      expect([200, 500]).toContain(response.status())
      expect(await runText(request, response)).toMatch(SSRF_BLOCK_RE)
    }
  )

  test(
    'API-SECURITY-OUTBOUND-SSRF-003: a webhook to a loopback sink is not delivered when enforcement is on, and is delivered when it is relaxed',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mockServer }) => {
      // This is the decisive spec of the three: it asserts the REQUEST ITSELF,
      // not a message. The sink is the in-process mock server on loopback,
      // which is a blocked address class, so the same URL is refused under
      // enforcement and delivered under the opt-out. Everything else is held
      // constant.
      const blockedPath = `ssrf-sink-blocked-${Date.now()}`
      const allowedPath = `ssrf-sink-allowed-${Date.now()}`
      await mockServer.seedResponse(blockedPath, { ok: true })
      await mockServer.seedResponse(allowedPath, { ok: true })

      // GIVEN: enforcement ON (global opt-out blanked).
      await startServerWithSchema(
        {
          name: 'ssrf-webhook-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [webhookAutomation('ssrf-webhook-sink')],
        },
        { env: { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '' } }
      )
      await createAuthenticatedAdmin()

      // WHEN: the webhook is aimed at the loopback sink.
      const blocked = await request.post('/api/automations/ssrf-webhook-sink/webhook', {
        data: { url: mockServer.getApiUrl(blockedPath) },
      })
      expect([200, 500]).toContain(blocked.status())
      expect(await runText(request, blocked)).toMatch(SSRF_BLOCK_RE)

      // THEN: the sink recorded nothing on that path — the fetch never happened.
      const afterBlocked = await mockServer.getApiRequests()
      expect(afterBlocked.filter((r) => r.path.includes(blockedPath))).toHaveLength(0)

      // CONTROL: the identical automation and an identical loopback URL, with
      // the global opt-out INHERITED rather than blanked, DOES reach the sink.
      // Without this the absence above would also be satisfied by a broken
      // sink, an unreachable mock server, or an automation that never ran.
      await startServerWithSchema({
        name: 'ssrf-webhook-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [webhookAutomation('ssrf-webhook-sink')],
      })
      await createAuthenticatedAdmin()

      const allowed = await request.post('/api/automations/ssrf-webhook-sink/webhook', {
        data: { url: mockServer.getApiUrl(allowedPath) },
      })
      expect(allowed.status()).toBe(200)

      const recorded = await mockServer.waitForApiRequest((r) => r.path.includes(allowedPath))
      expect(recorded.path).toContain(allowedPath)
    }
  )

  test(
    'API-SECURITY-OUTBOUND-SSRF-004: an AI action may not declare a baseUrl, so request data cannot steer the AI provider endpoint',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema }) => {
      // GIVEN / WHEN: an `ai/generate` action that tries to carry a `baseUrl`
      // prop templated from trigger data.
      //
      // The config refusal IS the control, so this spec pins the refusal:
      // AppSchema answers `Unknown property 'baseUrl'` on the ai actions.
      //
      // Deliberately NOT asserted: anything about the operator-supplied
      // `AI_BASE_URL` env var. The sovereignty default is local-first Ollama on
      // `http://localhost:11434/v1`, a loopback address, and operator env is a
      // trust boundary; request data is not.
      // WHEN: the config is loaded.
      const bootWithBaseUrl = startServerWithSchema({
        name: 'ssrf-ai-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'ssrf-ai-generate',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'generate',
                type: 'ai',
                operator: 'generate',
                props: {
                  prompt: 'summarise this',
                  baseUrl: '{{trigger.data.baseUrl}}',
                },
              },
            ],
          },
        ],
      })

      // THEN: the config is refused, naming the offending property.
      await expect(bootWithBaseUrl).rejects.toThrow(/baseUrl/)

      // CONTROL: the identical automation WITHOUT `baseUrl` boots. Without
      // this, the rejection above could be caused by any other part of the
      // config and the spec would prove nothing about `baseUrl` specifically.
      await startServerWithSchema({
        name: 'ssrf-ai-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'ssrf-ai-generate',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'generate',
                type: 'ai',
                operator: 'generate',
                props: { prompt: 'summarise this' },
              },
            ],
          },
        ],
      })
    }
  )

  test(
    'API-SECURITY-OUTBOUND-SSRF-005: file/transformImage resolves its source through storage and never over the network',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: two automations in one app — a `file/transformImage` whose
      // `source` is a remote URL, and a `file/upload` with the same shape.
      //
      // `source` of a transform is not an outbound surface:
      // `handleFileTransformImage` calls `resolveSourceKey` then
      // `storage.download(key)` — it never calls `resolveSource`, the only
      // path with a `fetch` behind it. This spec pins that structural property
      // so a future refactor cannot quietly turn `source` into a network sink.
      //
      // The opt-out is INHERITED here, not blanked: loopback must be reachable
      // for the control below to be able to succeed. If transformImage ever
      // did fetch, it would therefore succeed — which is exactly the condition
      // under which this test must fail.
      const transformPath = `ssrf-transform-sink-${Date.now()}`
      const uploadPath = `ssrf-upload-sink-${Date.now()}`
      await mockServer.seedResponse(transformPath, { ok: true })
      await mockServer.seedResponse(uploadPath, { ok: true })

      await startServerWithSchema({
        name: 'ssrf-transform-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'ssrf-transform',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'transform',
                type: 'file',
                operator: 'transformImage',
                props: { source: '{{trigger.data.url}}', width: 64 },
              },
            ],
          },
          {
            name: 'ssrf-upload-control',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'uploadFile',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.url}}',
                  path: 'imports/control.bin',
                  contentType: 'application/octet-stream',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: transformImage is handed a remote URL as its source.
      const transform = await request.post('/api/automations/ssrf-transform/webhook', {
        data: { url: mockServer.getApiUrl(transformPath) },
      })
      expect(transform.status()).toBe(200)

      // THEN: no outbound request was made — the URL was treated as a storage
      // key and simply missed.
      const afterTransform = await mockServer.getApiRequests()
      expect(afterTransform.filter((r) => r.path.includes(transformPath))).toHaveLength(0)

      // CONTROL: the sibling `file/upload` action, whose `source` IS a network
      // sink, reaches the very same mock server. This proves the sink works,
      // the URL is reachable, and loopback is permitted under this env — so
      // transformImage's silence is a property of transformImage.
      const upload = await request.post('/api/automations/ssrf-upload-control/webhook', {
        data: { url: mockServer.getApiUrl(uploadPath) },
      })
      expect(upload.status()).toBe(200)
      const recorded = await mockServer.waitForApiRequest((r) => r.path.includes(uploadPath))
      expect(recorded.path).toContain(uploadPath)
    }
  )

  test(
    'API-SECURITY-OUTBOUND-SSRF-007: an http action aimed at an IPv4-mapped IPv6 loopback literal is refused, not sent',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: an internal endpoint on loopback holding something only the
      // server itself should read, and an http action whose URL comes from the
      // caller, with the guard ON.
      const sinkPath = `mapped-sink-${Date.now()}`
      await mockServer.seedResponse(sinkPath, { apiKey: 'internal-only' })
      await startServerWithSchema(
        {
          name: 'ssrf-mapped-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [httpGetAutomation('ssrf-http-mapped')],
        },
        ENFORCED
      )
      await createAuthenticatedAdmin()

      // WHEN: the caller writes the loopback address as `[::ffff:127.0.0.1]` —
      // the same machine, spelled as IPv6. URL parsing normalises it to
      // `[::ffff:7f00:1]`, which no text pattern for `127.x` or `::1` matches.
      const blocked = await request.post('/api/automations/ssrf-http-mapped/webhook', {
        data: { url: viaIpv4MappedLiteral(mockServer.getApiUrl(sinkPath)) },
      })

      // THEN: nothing reached the endpoint, and the run names the refusal.
      expect([200, 500]).toContain(blocked.status())
      expect(await hitsOn(mockServer, sinkPath), 'requests that reached the loopback sink').toBe(0)
      expect(await runText(request, blocked)).toMatch(SSRF_BLOCK_RE)

      // CONTROL: the identical literal under the opt-out DOES reach the sink,
      // so the absence above is the guard and not an address this machine
      // cannot route.
      await startServerWithSchema({
        name: 'ssrf-mapped-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [httpGetAutomation('ssrf-http-mapped')],
      })
      await createAuthenticatedAdmin()
      const relaxed = await request.post('/api/automations/ssrf-http-mapped/webhook', {
        data: { url: viaIpv4MappedLiteral(mockServer.getApiUrl(sinkPath)) },
      })
      expect(relaxed.status()).toBe(200)
      expect(await hitsOn(mockServer, sinkPath)).toBe(1)
    }
  )

  test(
    'API-SECURITY-OUTBOUND-SSRF-008: an http action does not follow a redirect from a permitted host to a loopback address',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: a host the guard accepts that answers `302 Location:
      // http://127.0.0.1:…/` — the shape of a third-party endpoint turned
      // hostile — and an internal endpoint behind that Location. Beside them,
      // a second permitted host whose redirect stays on permitted hosts.
      const stamp = Date.now()
      const entry = `redirect-entry-${stamp}`
      const internal = `redirect-internal-${stamp}`
      const movedEntry = `moved-entry-${stamp}`
      const movedLanding = `moved-landing-${stamp}`
      await mockServer.seedResponse(internal, { apiKey: 'internal-only' })
      await seedRedirect(mockServer, entry, mockServer.getApiUrl(internal))
      await mockServer.seedResponse(movedLanding, { invoices: 12 })
      await seedRedirect(
        mockServer,
        movedEntry,
        viaPublicLookingHost(mockServer.getApiUrl(movedLanding))
      )

      await startServerWithSchema(
        {
          name: 'ssrf-redirect-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [httpGetAutomation('ssrf-http-redirect')],
        },
        enforcedBehindPartnerHop(mockServer)
      )
      await createAuthenticatedAdmin()

      // WHEN: the http action GETs the permitted host.
      const response = await request.post('/api/automations/ssrf-http-redirect/webhook', {
        data: { url: viaPublicLookingHost(mockServer.getApiUrl(entry)) },
      })

      // THEN: the first hop was made, the redirect to loopback was not
      // followed, and the run records the refusal.
      expect([200, 500]).toContain(response.status())
      expect(await hitsOn(mockServer, entry), 'the permitted first hop').toBe(1)
      expect(
        await hitsOn(mockServer, internal),
        'requests that followed the redirect to loopback'
      ).toBe(0)
      expect(await runText(request, response)).toMatch(SSRF_BLOCK_RE)

      // CONTROL: a redirect whose every hop is permitted is still followed, so the guard checks
      // each hop rather than refusing redirects outright.
      const moved = await request.post('/api/automations/ssrf-http-redirect/webhook', {
        data: { url: viaPublicLookingHost(mockServer.getApiUrl(movedEntry)) },
      })
      expect(moved.status()).toBe(200)
      expect(await hitsOn(mockServer, movedLanding), 'the permitted second hop').toBe(1)
    }
  )

  test(
    'API-SECURITY-OUTBOUND-SSRF-009: an outgoing table webhook does not follow a redirect to a loopback address',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: an orders table whose webhook points at a fulfilment partner's
      // endpoint — an address the operator wrote and the guard accepts — which
      // now answers `302` to a loopback address. The URL being operator-authored
      // is the point: a subscription that was safe when written is steered later
      // by whoever runs the receiving end.
      const stamp = Date.now()
      const entry = `fulfilment-${stamp}`
      const internal = `fulfilment-internal-${stamp}`
      await mockServer.seedResponse(internal, { apiKey: 'internal-only' })
      await seedRedirect(mockServer, entry, mockServer.getApiUrl(internal))

      await startServerWithSchema(
        {
          name: 'ssrf-table-webhook-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'orders',
              fields: [{ id: 1, name: 'total', type: 'decimal', required: true }],
              webhooks: [
                {
                  name: 'fulfilment',
                  url: viaPublicLookingHost(mockServer.getApiUrl(entry)),
                  events: ['create'],
                  retry: { maxAttempts: 0 },
                },
              ],
            },
          ],
        },
        enforcedBehindPartnerHop(mockServer)
      )
      await createAuthenticatedAdmin()

      // WHEN: an order is created, firing the webhook.
      const created = await request.post('/api/tables/orders/records', {
        data: { fields: { total: 1240 } },
      })
      expect(created.status()).toBe(201)
      await expect
        .poll(async () => {
          const list = await request.get('/api/tables/orders/webhooks/fulfilment/deliveries')
          return ((await list.json()) as { deliveries: unknown[] }).deliveries.length
        })
        .toBeGreaterThan(0)

      // THEN: the partner's endpoint was called, the redirect was not
      // followed, and the delivery log records a refused delivery.
      expect(await hitsOn(mockServer, entry), 'the permitted first hop').toBe(1)
      expect(
        await hitsOn(mockServer, internal),
        'requests that followed the redirect to loopback'
      ).toBe(0)
      const list = await request.get('/api/tables/orders/webhooks/fulfilment/deliveries')
      const [delivery] = (
        (await list.json()) as {
          deliveries: Array<{ status: string; error: string | null }>
        }
      ).deliveries
      expect(delivery?.status).toBe('failed')
      expect(String(delivery?.error)).toMatch(SSRF_BLOCK_RE)
    }
  )

  test(
    'API-SECURITY-OUTBOUND-SSRF-010: a connection operation does not follow a redirect to a loopback address, so its credentials go nowhere else',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: a bearer connection to an invoicing service the guard accepts,
      // whose `get-invoices` endpoint answers `302` to a loopback address. A
      // connection call carries the stored token, so a followed redirect would
      // send that token on to an address nobody configured.
      const stamp = Date.now()
      const entry = `invoices-${stamp}`
      const internal = `invoices-internal-${stamp}`
      await mockServer.seedResponse(internal, { apiKey: 'internal-only' })
      await seedRedirect(mockServer, entry, mockServer.getApiUrl(internal))

      await startServerWithSchema(
        {
          name: 'ssrf-connection-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          connections: [
            {
              name: 'invoicing',
              type: 'bearer',
              props: { token: 'inv_live_atelier_marceau' },
              baseUrl: viaPublicLookingHost(mockServer.getApiUrl('').replace(/\/$/, '')),
              operations: [{ name: 'get-invoices', method: 'GET', path: `/${entry}` }],
            },
          ],
          automations: [
            {
              name: 'ssrf-connection-redirect',
              trigger: { type: 'manual' },
              actions: [
                {
                  name: 'fetchInvoices',
                  type: 'connection',
                  operator: 'call',
                  props: { connection: 'invoicing', operation: 'get-invoices' },
                },
              ],
            },
          ],
        },
        enforcedBehindPartnerHop(mockServer)
      )
      await createAuthenticatedAdmin()

      // WHEN: the automation calls the operation.
      const triggered = await request.post('/api/automations/ssrf-connection-redirect/trigger')
      expect(triggered.status()).toBe(200)

      // THEN: the operation's endpoint was called with the token, the redirect
      // was not followed, and the step fails naming the refusal.
      const calls = (await mockServer.getApiRequests()).filter((r) => r.path.endsWith(`/${entry}`))
      expect(calls, 'the permitted first hop').toHaveLength(1)
      expect(calls[0]?.headers['authorization']).toBe('Bearer inv_live_atelier_marceau')
      expect(
        await hitsOn(mockServer, internal),
        'requests that followed the redirect to loopback'
      ).toBe(0)
      const run = await runDetail(request, triggered)
      const step = run.steps.find((s) => s.name === 'fetchInvoices')
      expect(step?.status).toBe('failed')
      expect(String(step?.error)).toMatch(SSRF_BLOCK_RE)
    }
  )

  test(
    'API-SECURITY-OUTBOUND-SSRF-011: an http action aimed at a carrier-grade NAT address is refused, not sent',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: an http action whose URL comes from the caller, the guard ON,
      // and a one-second timeout so a request that does leave fails fast.
      await startServerWithSchema(
        {
          name: 'ssrf-cgnat-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [httpGetAutomation('ssrf-http-cgnat', 1000)],
        },
        ENFORCED
      )
      await createAuthenticatedAdmin()

      // WHEN: the caller aims it at `100.100.100.200` — inside 100.64.0.0/10,
      // the carrier-grade NAT range a cloud provider or an overlay network uses
      // for its own internal services (one metadata service lives at exactly
      // this address).
      const response = await request.post('/api/automations/ssrf-http-cgnat/webhook', {
        data: { url: 'http://100.100.100.200/latest/meta-data/' },
      })

      // THEN: the run names an outbound-address refusal. A request that left
      // the process fails differently — a timeout or a connection error — and
      // no such message matches the guard's vocabulary.
      expect([200, 500]).toContain(response.status())
      expect(await runText(request, response)).toMatch(SSRF_BLOCK_RE)
    }
  )

  test(
    'API-SECURITY-OUTBOUND-SSRF-012: an http action stops reading a response body at the cap instead of waiting for the end of it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      test.setTimeout(90_000)
      // GIVEN: an export endpoint that sends its status, its headers and five
      // MiB of CSV, then never finishes — and an http action reading it. The
      // opt-out is INHERITED: this criterion is about the body, not the
      // address, and the host is on loopback.
      const host = await startEndlessBodyHost()
      try {
        await startServerWithSchema({
          name: 'body-cap-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [httpGetAutomation('read-export')],
        })
        await createAuthenticatedAdmin()

        // WHEN: the automation runs.
        const response = await request
          .post('/api/automations/read-export/webhook', {
            data: { url: `${host.origin}/exports/ledger.csv` },
            timeout: 30_000,
          })
          .catch(() => undefined)

        // THEN: the run finishes. Reading up to the cap needs 64 KiB of the
        // body; waiting for its end waits forever.
        expect(
          response,
          'the run finished instead of waiting for a body that never ends'
        ).toBeDefined()
        if (response === undefined) return
        expect(response.status()).toBe(200)

        // AND: the step recorded the status and headers, the body up to the
        // cap, and that it was cut.
        const run = await runDetail(request, response)
        const answer = run.steps.find((s) => s.name === 'fetchUrl')?.output?.['response'] as
          | {
              readonly status?: number
              readonly headers?: Record<string, string>
              readonly body?: string
              readonly truncated?: boolean
            }
          | undefined
        expect(answer?.status).toBe(200)
        expect(answer?.headers?.['x-export-id']).toBe('ledger-2026-q3')
        expect(answer?.truncated).toBe(true)
        expect(answer?.body?.length).toBe(RESPONSE_BODY_CAP)

        // AND: the rest of the body was abandoned, not held open.
        await expect.poll(() => host.abandoned()).toBe(true)
      } finally {
        await host.stop()
      }
    }
  )

  test(
    'API-SECURITY-OUTBOUND-SSRF-013: an http action aimed at a name under .localhost is refused as loopback, as a first URL and as a redirect hop, in any case and with a trailing dot',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: three sinks on the loopback mock, reached by three spellings of
      // a `.localhost` name — the shape of the desktop sidecar's own API or a
      // local Ollama, one name away from any URL a record supplies
      const stamp = Date.now()
      const spellings = [
        { host: 'ssrf-sidecar.localhost', sink: `sidecar-${stamp}` },
        { host: 'Ollama.LOCALHOST', sink: `ollama-${stamp}` },
        { host: 'admin.localhost.', sink: `admin-${stamp}` },
      ] as const
      const via = (host: string, path: string): string =>
        mockServer.getApiUrl(path).replace('://127.0.0.1:', `://${host}:`)
      for (const { sink } of spellings) {
        await mockServer.seedResponse(sink, { apiKey: 'internal-only' })
      }
      const app = {
        name: 'ssrf-dot-localhost-app',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        automations: [httpGetAutomation('ssrf-dot-localhost', 1000)],
      }

      // CONTROL: with the opt-out on, each spelling really reaches the mock —
      // on this machine the names land on loopback, so a zero below is a refusal
      const controlSinks = spellings.map(({ sink }) => `${sink}-control`)
      for (const sink of controlSinks) {
        await mockServer.seedResponse(sink, { ok: true })
      }
      await startServerWithSchema(app)
      await createAuthenticatedAdmin()
      for (const [index, { host }] of spellings.entries()) {
        const relaxed = await request.post('/api/automations/ssrf-dot-localhost/webhook', {
          data: { url: via(host, controlSinks[index]!) },
        })
        expect(relaxed.status()).toBe(200)
        expect(await hitsOn(mockServer, controlSinks[index]!), `relaxed ${host}`).toBe(1)
      }

      // WHEN: the guard is on and the action is given each spelling directly
      await startServerWithSchema(app, {
        ...enforcedBehindPartnerHop(mockServer),
        freshDatabase: true,
      })
      await createAuthenticatedAdmin()
      for (const { host, sink } of spellings) {
        const response = await request.post('/api/automations/ssrf-dot-localhost/webhook', {
          data: { url: via(host, sink) },
        })

        // THEN: no request left, and the run names the refusal
        expect([200, 500]).toContain(response.status())
        expect(await hitsOn(mockServer, sink), `enforced ${host}`).toBe(0)
        expect(await runText(request, response)).toMatch(SSRF_BLOCK_RE)
      }

      // WHEN: a permitted host answers with a redirect to a `.localhost` name
      const entry = `dot-localhost-entry-${stamp}`
      const hopSink = `dot-localhost-hop-${stamp}`
      await mockServer.seedResponse(hopSink, { apiKey: 'internal-only' })
      await seedRedirect(mockServer, entry, via('ssrf-sidecar.localhost', hopSink))
      const redirected = await request.post('/api/automations/ssrf-dot-localhost/webhook', {
        data: { url: viaPublicLookingHost(mockServer.getApiUrl(entry)) },
      })

      // THEN: the first hop was made and the redirect was not followed
      expect([200, 500]).toContain(redirected.status())
      expect(await hitsOn(mockServer, entry), 'the permitted first hop').toBe(1)
      expect(await hitsOn(mockServer, hopSink), 'requests that followed the redirect').toBe(0)
      expect(await runText(request, redirected)).toMatch(SSRF_BLOCK_RE)
    }
  )

  test(
    'API-SECURITY-OUTBOUND-SSRF-015: an http action aimed at a name that resolves to a loopback address is refused, not sent, and reaches it under the opt-out',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: an internal billing sidecar on loopback, reachable under a NAME
      // that spells nothing private — `billing-sidecar.test` — but that the
      // resolver answers with 127.0.0.1, the way an intranet DNS answers
      // `intranet.example.com` with 10.0.0.5. An http action takes its URL
      // from the caller, with the guard ON.
      const sinkPath = `resolved-sink-${Date.now()}`
      await mockServer.seedResponse(sinkPath, { apiKey: 'internal-only' })
      const app = {
        name: 'ssrf-resolved-app',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        automations: [httpGetAutomation('ssrf-http-resolved', 1000)],
      }
      await startServerWithSchema(app, resolvingToLoopback(mockServer))
      await createAuthenticatedAdmin()

      // WHEN: the caller aims the action at that name.
      const blocked = await request.post('/api/automations/ssrf-http-resolved/webhook', {
        data: { url: viaResolvedLoopbackHost(mockServer.getApiUrl(sinkPath)) },
      })

      // THEN: nothing reached the sidecar, and the run names the refusal.
      expect([200, 500]).toContain(blocked.status())
      expect(await hitsOn(mockServer, sinkPath), 'requests that reached the loopback sink').toBe(0)
      expect(await runText(request, blocked)).toMatch(SSRF_BLOCK_RE)

      // CONTROL: the identical server with the opt-out set reaches the sink
      // through the very same name, so the zero above is the guard's doing
      // and not a name nothing can reach.
      await startServerWithSchema(app, {
        ...resolvingToLoopback(mockServer, { relaxed: true }),
        freshDatabase: true,
      })
      await createAuthenticatedAdmin()
      const relaxed = await request.post('/api/automations/ssrf-http-resolved/webhook', {
        data: { url: viaResolvedLoopbackHost(mockServer.getApiUrl(sinkPath)) },
      })
      expect(relaxed.status()).toBe(200)
      expect(await hitsOn(mockServer, sinkPath)).toBe(1)
    }
  )

  test(
    'API-SECURITY-OUTBOUND-SSRF-016: an http action does not follow a redirect to a name that resolves to a loopback address',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: a partner host the guard accepts that answers `302` to
      // `billing-sidecar.test` — a name that resolves to loopback — and the
      // internal endpoint behind it. Every hop is a name, so no hop is
      // refused by how it is spelled.
      const stamp = Date.now()
      const entry = `resolved-redirect-entry-${stamp}`
      const internal = `resolved-redirect-internal-${stamp}`
      await mockServer.seedResponse(internal, { apiKey: 'internal-only' })
      await seedRedirect(mockServer, entry, viaResolvedLoopbackHost(mockServer.getApiUrl(internal)))
      await startServerWithSchema(
        {
          name: 'ssrf-resolved-redirect-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [httpGetAutomation('ssrf-http-resolved-redirect', 1000)],
        },
        resolvingToLoopback(mockServer)
      )
      await createAuthenticatedAdmin()

      // WHEN: the http action GETs the partner host.
      const response = await request.post('/api/automations/ssrf-http-resolved-redirect/webhook', {
        data: { url: viaPublicLookingHost(mockServer.getApiUrl(entry)) },
      })

      // THEN: the first hop was made, the hop to the name that resolves to
      // loopback was not, and the run names the refusal.
      expect([200, 500]).toContain(response.status())
      expect(await hitsOn(mockServer, entry), 'the permitted first hop').toBe(1)
      expect(
        await hitsOn(mockServer, internal),
        'requests that followed the redirect to a name resolving to loopback'
      ).toBe(0)
      expect(await runText(request, response)).toMatch(SSRF_BLOCK_RE)
    }
  )

  test(
    'API-SECURITY-OUTBOUND-SSRF-017: a webhook action aimed at a name that resolves to a loopback address delivers nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: a webhook action whose destination comes from trigger data,
      // with the guard ON and `billing-sidecar.test` resolving to loopback.
      const sinkPath = `resolved-webhook-sink-${Date.now()}`
      await mockServer.seedResponse(sinkPath, { ok: true })
      await startServerWithSchema(
        {
          name: 'ssrf-resolved-webhook-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [webhookAutomation('ssrf-webhook-resolved')],
        },
        resolvingToLoopback(mockServer)
      )
      await createAuthenticatedAdmin()

      // WHEN: the webhook is aimed at that name.
      const blocked = await request.post('/api/automations/ssrf-webhook-resolved/webhook', {
        data: { url: viaResolvedLoopbackHost(mockServer.getApiUrl(sinkPath)) },
      })

      // THEN: the sink recorded nothing, and the run names the refusal.
      expect([200, 500]).toContain(blocked.status())
      expect(await hitsOn(mockServer, sinkPath), 'deliveries that reached the loopback sink').toBe(
        0
      )
      expect(await runText(request, blocked)).toMatch(SSRF_BLOCK_RE)
    }
  )

  test(
    'API-SECURITY-OUTBOUND-SSRF-018: an outgoing table webhook to a name that resolves to a loopback address is recorded as a refused delivery',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: an orders table subscribed to a fulfilment endpoint whose NAME
      // the operator wrote, and which now resolves to loopback — the shape of
      // a partner domain whose DNS was repointed after the subscription was
      // written.
      const sinkPath = `resolved-fulfilment-${Date.now()}`
      await mockServer.seedResponse(sinkPath, { received: true })
      await startServerWithSchema(
        {
          name: 'ssrf-resolved-table-webhook-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'orders',
              fields: [{ id: 1, name: 'total', type: 'decimal', required: true }],
              webhooks: [
                {
                  name: 'fulfilment',
                  url: viaResolvedLoopbackHost(mockServer.getApiUrl(sinkPath)),
                  events: ['create'],
                  retry: { maxAttempts: 0 },
                },
              ],
            },
          ],
        },
        resolvingToLoopback(mockServer)
      )
      await createAuthenticatedAdmin()

      // WHEN: an order is created, firing the webhook.
      const created = await request.post('/api/tables/orders/records', {
        data: { fields: { total: 1240 } },
      })
      expect(created.status()).toBe(201)
      await expect
        .poll(async () => {
          const list = await request.get('/api/tables/orders/webhooks/fulfilment/deliveries')
          return ((await list.json()) as { deliveries: unknown[] }).deliveries.length
        })
        .toBeGreaterThan(0)

      // THEN: nothing reached the loopback endpoint, and the delivery log
      // records a failed delivery that names the refusal.
      expect(await hitsOn(mockServer, sinkPath), 'deliveries that reached the loopback sink').toBe(
        0
      )
      const list = await request.get('/api/tables/orders/webhooks/fulfilment/deliveries')
      const [delivery] = (
        (await list.json()) as {
          deliveries: Array<{ status: string; error: string | null }>
        }
      ).deliveries
      expect(delivery?.status).toBe('failed')
      expect(String(delivery?.error)).toMatch(SSRF_BLOCK_RE)
    }
  )

  test(
    'API-SECURITY-OUTBOUND-SSRF-019: a connection whose base URL or token endpoint is a name that resolves to a loopback address sends its credential nowhere',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: two connections whose addresses the operator wrote as names
      // that now resolve to loopback — a bearer connection to an invoicing
      // API, and a token-exchange connection whose token endpoint receives
      // the stored client secret. The API the second one is used against is a
      // permitted partner host.
      const stamp = Date.now()
      const invoices = `resolved-invoices-${stamp}`
      const tokenPath = `resolved-token-${stamp}`
      const payables = `resolved-payables-${stamp}`
      await mockServer.seedResponse(invoices, { invoices: [] })
      await mockServer.seedResponse(tokenPath, {
        access_token: 'spk_live_atelier',
        expires_in: 1200,
      })
      await mockServer.seedResponse(payables, { payables: [] })
      await startServerWithSchema(
        {
          name: 'ssrf-resolved-connection-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          connections: [
            {
              name: 'invoicing',
              type: 'bearer',
              props: { token: 'inv_live_atelier_marceau' },
              baseUrl: viaResolvedLoopbackHost(mockServer.getApiUrl('').replace(/\/$/, '')),
              operations: [{ name: 'get-invoices', method: 'GET', path: `/${invoices}` }],
            },
            {
              name: 'spendesk',
              type: 'tokenExchange',
              baseUrl: viaPublicLookingHost(mockServer.getApiUrl('')),
              props: {
                tokenUrl: viaResolvedLoopbackHost(mockServer.getApiUrl(tokenPath)),
                body: {
                  client_id: 'atelier-spendesk-id',
                  client_secret: 'atelier-spendesk-secret',
                },
              },
            },
          ],
          automations: [
            {
              name: 'fetch-invoices',
              trigger: { type: 'manual' },
              actions: [
                {
                  name: 'fetchInvoices',
                  type: 'connection',
                  operator: 'call',
                  props: { connection: 'invoicing', operation: 'get-invoices' },
                },
              ],
            },
            {
              name: 'export-payables',
              trigger: { type: 'manual' },
              actions: [
                {
                  name: 'fetchPayables',
                  type: 'http',
                  operator: 'get',
                  props: {
                    url: viaPublicLookingHost(mockServer.getApiUrl(payables)),
                    connection: 'spendesk',
                  },
                },
              ],
            },
          ],
        },
        resolvingToLoopback(mockServer)
      )
      await createAuthenticatedAdmin()

      // WHEN: both automations run.
      const invoicesRun = await request.post('/api/automations/fetch-invoices/trigger')
      const payablesRun = await request.post('/api/automations/export-payables/trigger')
      expect(invoicesRun.status()).toBe(200)
      expect(payablesRun.status()).toBe(200)

      // THEN: neither the bearer token nor the client secret reached the
      // loopback endpoints, the API was never called without its token, and
      // both steps fail naming the refusal.
      expect(await hitsOn(mockServer, invoices), 'calls carrying the bearer token').toBe(0)
      expect(await hitsOn(mockServer, tokenPath), 'token requests carrying the secret').toBe(0)
      expect(await hitsOn(mockServer, payables), 'API calls made without a token').toBe(0)
      const invoicesStep = (await runDetail(request, invoicesRun)).steps.find(
        (s) => s.name === 'fetchInvoices'
      )
      expect(invoicesStep?.status).toBe('failed')
      expect(String(invoicesStep?.error)).toMatch(SSRF_BLOCK_RE)
      const payablesStep = (await runDetail(request, payablesRun)).steps.find(
        (s) => s.name === 'fetchPayables'
      )
      expect(payablesStep?.status).toBe('failed')
      expect(String(payablesStep?.error)).toMatch(SSRF_BLOCK_RE)
    }
  )

  test(
    'API-SECURITY-OUTBOUND-SSRF-020: the test resolver hint is ignored on a deployment whose public address is not loopback',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, mockServer }) => {
      // GIVEN: a server that declares a public address, started with
      // SOVRIUM_TEST_RESOLVE_HOST naming `billing-sidecar.test` as loopback.
      // The hint exists for the test suite; on a public deployment it must
      // change nothing, whatever the operator's environment holds. The guard
      // is ON, and the proxy is the one route by which the name can arrive.
      const sinkPath = `resolved-public-${Date.now()}`
      await mockServer.seedResponse(sinkPath, { ok: true })
      const hinted = resolvingToLoopback(mockServer)
      await startServerWithSchema(
        {
          name: 'ssrf-resolved-public-app',
          automations: [httpGetAutomation('ssrf-http-resolved-public', 1000)],
        },
        { env: { ...hinted.env, BASE_URL: 'https://crm.atelier-marceau.example' } }
      )

      // WHEN: an http action is aimed at the hinted name.
      const response = await request.post('/api/automations/ssrf-http-resolved-public/webhook', {
        data: { url: viaResolvedLoopbackHost(mockServer.getApiUrl(sinkPath)) },
      })

      // THEN: the hint was not read — the name resolved nowhere on this
      // machine, so the request was handed to the proxy as it would be in
      // production, and the proxy delivered it. Had the hint been honoured,
      // the guard would have refused the name and the sink would hold 0.
      expect([200, 500]).toContain(response.status())
      expect(await hitsOn(mockServer, sinkPath), 'the request the proxy delivered').toBe(1)
    }
  )

  test(
    'API-SECURITY-OUTBOUND-SSRF-021: a refused outbound request of an automation is logged once at warning level with its reason, host, automation, run and step, never its path or query',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, mockServer, serverOutput }) => {
      // GIVEN: a lead poller whose http step fetches the address it is handed,
      // with the guard ON. Its operator has nothing but the server's log to
      // learn why a fetch failed.
      const sinkPath = `refusal-log-sink-${Date.now()}`
      await mockServer.seedResponse(sinkPath, { leads: [] })
      await startServerWithSchema(
        { name: 'lead-poller', automations: [httpGetAutomation('lead-poller-fetch', 1000)] },
        ENFORCED
      )
      const before = serverOutput().length

      // WHEN: the step is aimed at a loopback address whose query carries a token
      const response = await request.post('/api/automations/lead-poller-fetch/webhook', {
        data: { url: `${mockServer.getApiUrl(sinkPath)}?token=s3cr3t-poll-token` },
      })
      const { id: runId } = (await response.json()) as { readonly id: string }

      // THEN: nothing was sent
      expect(await hitsOn(mockServer, sinkPath), 'requests that reached the loopback sink').toBe(0)

      // AND: exactly one log line names the refusal, at warning level, with
      // the reason, the host, the automation, the run and the step
      const refusalLines = (): readonly string[] =>
        serverOutput()
          .slice(before)
          .split('\n')
          .filter((line) => line.includes('lead-poller-fetch') && line.includes('127.0.0.1'))
      await expect.poll(() => refusalLines().length, { timeout: 5000 }).toBe(1)
      const [line = ''] = refusalLines()
      expect(line).toMatch(/warn|⚠/i)
      expect(line).toContain('private-host')
      expect(line).toContain(runId)
      expect(line).toContain('fetchUrl')

      // AND: the line carries neither the path nor the query string
      expect(line).not.toContain(sinkPath)
      expect(line).not.toContain('s3cr3t-poll-token')
    }
  )

  test(
    'API-SECURITY-OUTBOUND-SSRF-022: a host listed in SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS reaches the private address it resolves to, whatever the case it is listed in',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, mockServer }) => {
      // GIVEN: a ledger service on the operator's network, `ledger-sidecar.test`,
      // which resolves to 10.20.30.40. The guard is ON and the operator lists
      // that one host, written in capitals as people often type it.
      const sinkPath = `allowlist-ledger-${Date.now()}`
      await mockServer.seedResponse(sinkPath, { balance: 1250, currency: 'EUR' })
      await startServerWithSchema(
        { name: 'ledger-sync', automations: [httpGetAutomation('ledger-sync-fetch', 1000)] },
        allowListed(mockServer, 'LEDGER-SIDECAR.test')
      )

      // WHEN: the http step fetches the ledger by its name
      const response = await request.post('/api/automations/ledger-sync-fetch/webhook', {
        data: { url: viaHost(mockServer.getApiUrl(sinkPath), PRIVATE_LEDGER_HOST) },
      })

      // THEN: the request reached the ledger and the run completed.
      expect(response.status()).toBe(200)
      expect(await hitsOn(mockServer, sinkPath), 'requests that reached the ledger').toBe(1)
    }
  )

  test(
    'API-SECURITY-OUTBOUND-SSRF-023: a private host that is not listed is refused, as a first address and as the redirect of a listed host',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, mockServer }) => {
      // GIVEN: a payroll service, `payroll-sidecar.test`, on the same private
      // network as the ledger, which is the only host the operator listed. The
      // ledger answers one path with a redirect to the payroll service.
      const stamp = Date.now()
      const payrollPath = `allowlist-payroll-${stamp}`
      const ledgerRedirect = `allowlist-ledger-redirect-${stamp}`
      await mockServer.seedResponse(payrollPath, { salaries: 'confidential' })
      await seedRedirect(
        mockServer,
        ledgerRedirect,
        viaHost(mockServer.getApiUrl(payrollPath), PRIVATE_PAYROLL_HOST)
      )
      await startServerWithSchema(
        { name: 'ledger-sync', automations: [httpGetAutomation('ledger-sync-fetch', 1000)] },
        allowListed(mockServer, PRIVATE_LEDGER_HOST)
      )

      // WHEN: the step is aimed at the payroll service directly
      const direct = await request.post('/api/automations/ledger-sync-fetch/webhook', {
        data: { url: viaHost(mockServer.getApiUrl(payrollPath), PRIVATE_PAYROLL_HOST) },
      })

      // THEN: nothing reached it
      expect([200, 500]).toContain(direct.status())
      expect(await hitsOn(mockServer, payrollPath), 'requests that reached payroll').toBe(0)

      // WHEN: the step fetches the listed ledger, which redirects to payroll
      const redirected = await request.post('/api/automations/ledger-sync-fetch/webhook', {
        data: { url: viaHost(mockServer.getApiUrl(ledgerRedirect), PRIVATE_LEDGER_HOST) },
      })

      // THEN: the listed ledger was reached, the hop to payroll was not followed
      expect([200, 500]).toContain(redirected.status())
      expect(await hitsOn(mockServer, ledgerRedirect), 'the listed first hop').toBe(1)
      expect(await hitsOn(mockServer, payrollPath), 'requests that reached payroll').toBe(0)
    }
  )

  test(
    'API-SECURITY-OUTBOUND-SSRF-024: a cloud metadata address stays refused when a listed name resolves to it, and a step aimed at the address itself is refused as link-local',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: an operator who listed a name that resolves to the metadata
      // address, and the ledger. The guard is ON. (Listing the address itself
      // refuses to start: -027.)
      const stamp = Date.now()
      const mirrorPath = `allowlist-metadata-${stamp}`
      const ledgerPath = `allowlist-metadata-control-${stamp}`
      await mockServer.seedResponse(mirrorPath, { AccessKeyId: 'ASIA-not-for-you' })
      await mockServer.seedResponse(ledgerPath, { balance: 1250 })
      await startServerWithSchema(
        {
          name: 'ledger-sync',
          auth: { strategies: [{ type: 'emailAndPassword' as const }] },
          automations: [httpGetAutomation('ledger-sync-fetch', 1000)],
        },
        allowListed(mockServer, `${METADATA_MIRROR_HOST},${PRIVATE_LEDGER_HOST}`)
      )
      await createAuthenticatedAdmin()

      // WHEN: the step is aimed at the name that resolves to the metadata address
      const byName = await request.post('/api/automations/ledger-sync-fetch/webhook', {
        data: { url: viaHost(mockServer.getApiUrl(mirrorPath), METADATA_MIRROR_HOST) },
      })

      // THEN: nothing was sent
      expect([200, 500]).toContain(byName.status())
      expect(await hitsOn(mockServer, mirrorPath), 'requests that reached the mirror').toBe(0)
      expect(await runText(request, byName)).toMatch(SSRF_BLOCK_RE)

      // WHEN: the step is aimed at the metadata address itself
      const byAddress = await request.post('/api/automations/ledger-sync-fetch/webhook', {
        data: { url: METADATA_URL },
      })

      // THEN: it is refused as a link-local address
      expect([200, 500]).toContain(byAddress.status())
      expect(await runText(request, byAddress)).toMatch(/link.?local/i)

      // CONTROL: the ledger, listed in the same variable, is reached, so the
      // list is read and the zeros above are the metadata rule's doing
      const control = await request.post('/api/automations/ledger-sync-fetch/webhook', {
        data: { url: viaHost(mockServer.getApiUrl(ledgerPath), PRIVATE_LEDGER_HOST) },
      })
      expect(control.status()).toBe(200)
      expect(await hitsOn(mockServer, ledgerPath), 'requests that reached the ledger').toBe(1)
    }
  )

  test(
    'API-SECURITY-OUTBOUND-SSRF-025: a host listed with a port reaches that port only',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, mockServer }) => {
      // GIVEN: the ledger listed on port 1, not on the port it answers on
      const stamp = Date.now()
      const sinkPath = `allowlist-port-${stamp}`
      await mockServer.seedResponse(sinkPath, { balance: 1250 })
      const app = {
        name: 'ledger-sync',
        automations: [httpGetAutomation('ledger-sync-fetch', 1000)],
      }
      const ledgerUrl = viaHost(mockServer.getApiUrl(sinkPath), PRIVATE_LEDGER_HOST)
      await startServerWithSchema(app, allowListed(mockServer, `${PRIVATE_LEDGER_HOST}:1`))

      // WHEN: the step fetches the ledger on its real port
      const otherPort = await request.post('/api/automations/ledger-sync-fetch/webhook', {
        data: { url: ledgerUrl },
      })

      // THEN: the entry does not cover that port, so nothing was sent
      expect([200, 500]).toContain(otherPort.status())
      expect(await hitsOn(mockServer, sinkPath), 'requests on an unlisted port').toBe(0)

      // WHEN: the operator lists the ledger on the port it answers on
      await startServerWithSchema(app, {
        ...allowListed(mockServer, `${PRIVATE_LEDGER_HOST}:${mockPort(mockServer)}`),
        freshDatabase: true,
      })
      const listedPort = await request.post('/api/automations/ledger-sync-fetch/webhook', {
        data: { url: ledgerUrl },
      })

      // THEN: the same request reaches it
      expect(listedPort.status()).toBe(200)
      expect(await hitsOn(mockServer, sinkPath), 'requests on the listed port').toBe(1)
    }
  )

  test(
    'API-SECURITY-OUTBOUND-SSRF-026: an entry with a wildcard, a range or a port outside 1 to 65535 refuses to start, naming the entry',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: an operator who tried to open a whole zone, a whole network,
      // and a port that does not exist
      const app = { name: 'ledger-sync', automations: [httpGetAutomation('ledger-sync-fetch')] }
      for (const entry of ['*.corp.example', '10.0.0.0/8', `${PRIVATE_LEDGER_HOST}:0`]) {
        // WHEN: the server starts with that entry beside a valid one
        const refusal = await bootRefusal(
          startServerWithSchema(app, {
            env: {
              ...ENFORCED.env,
              SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: `${PRIVATE_LEDGER_HOST},${entry}`,
            },
          })
        )

        // THEN: it refuses to start, and one line names the variable and the entry
        expect(refusal, `"${entry}" should refuse to start`).toBeDefined()
        const line = (refusal ?? '')
          .split('\n')
          .find(
            (candidate) =>
              candidate.includes('SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS') &&
              candidate.includes(entry)
          )
        expect(line, `no error line names "${entry}"`).toBeDefined()
      }
    }
  )

  test(
    'API-SECURITY-OUTBOUND-SSRF-027: an entry that is a link-local or cloud metadata address, in any spelling, refuses to start, naming the entry and saying it is never reachable',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: an operator who tried to open the metadata endpoints of three
      // clouds, the IPv4 one also with a port, and an IPv6 link-local address,
      // each beside a valid entry
      const app = { name: 'ledger-sync', automations: [httpGetAutomation('ledger-sync-fetch')] }
      for (const entry of [
        '169.254.169.254',
        '169.254.169.254:80',
        '100.100.100.200',
        'fd00:ec2:0:0:0:0:0:254',
        '[fe80::1]',
      ]) {
        // WHEN: the server starts with that entry listed
        const refusal = await bootRefusal(
          startServerWithSchema(app, {
            env: {
              ...ENFORCED.env,
              SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: `${PRIVATE_LEDGER_HOST},${entry}`,
            },
          })
        )

        // THEN: it refuses to start, and one line names the variable, the
        // entry, and why listing it can never take effect
        expect(refusal, `"${entry}" should refuse to start`).toBeDefined()
        const line = (refusal ?? '')
          .split('\n')
          .find(
            (candidate) =>
              candidate.includes('SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS') &&
              candidate.includes(entry)
          )
        expect(line, `no error line names "${entry}"`).toBeDefined()
        expect(line).toMatch(/never reachable/i)
      }

      // CONTROL: the valid entry alone starts, so the refusals above are the
      // listed address's doing
      const valid = await bootRefusal(
        startServerWithSchema(app, {
          env: { ...ENFORCED.env, SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: PRIVATE_LEDGER_HOST },
        })
      )
      expect(valid).toBeUndefined()
    }
  )

  // --------------------------------------------------------------------------
  // -028 TO -034: the outbound egress an operator declares
  //
  // Every name below leaves through the mock server acting as HTTP_PROXY
  // (`enforcedBehindPartnerHop`), so a request the allow-list wrongly lets
  // through is DELIVERED and counted: the oracle is the sink's request count,
  // and each spec has a listed host reached as its control.
  // --------------------------------------------------------------------------

  test(
    'API-SECURITY-OUTBOUND-SSRF-028: with SOVRIUM_EGRESS_ALLOW_HOSTS set, an http or webhook step aimed at a host it does not list sends nothing and the run reports why, while a listed host is reached',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: a shop whose operator lets its automations reach its payment
      // partner only, `partner-hop.example`
      const stamp = Date.now()
      const partnerPath = `egress-partner-${stamp}`
      const vendorPath = `egress-vendor-${stamp}`
      const vendorHookPath = `egress-vendor-hook-${stamp}`
      await mockServer.seedResponse(partnerPath, { status: 'paid' })
      await mockServer.seedResponse(vendorPath, { leads: ['exfiltrated'] })
      await mockServer.seedResponse(vendorHookPath, { ok: true })
      await startServerWithSchema(
        {
          name: 'atelier-shop',
          auth: { strategies: [{ type: 'emailAndPassword' as const }] },
          automations: [httpGetAutomation('shop-fetch', 1000), webhookAutomation('shop-notify')],
        },
        {
          env: {
            ...enforcedBehindPartnerHop(mockServer).env,
            SOVRIUM_EGRESS_ALLOW_HOSTS: PUBLIC_LOOKING_HOST,
          },
        }
      )
      await createAuthenticatedAdmin()

      // WHEN: the http step is aimed at another public host
      const toVendor = await request.post('/api/automations/shop-fetch/webhook', {
        data: { url: viaHost(mockServer.getApiUrl(vendorPath), 'other-vendor.example') },
      })

      // THEN: nothing reached it, and the run says the host is not allowed
      expect([200, 500]).toContain(toVendor.status())
      expect(await hitsOn(mockServer, vendorPath), 'requests that reached the vendor').toBe(0)
      expect(await runText(request, toVendor)).toMatch(/not allowed/i)

      // WHEN: the webhook step is aimed at the same unlisted host
      const hookToVendor = await request.post('/api/automations/shop-notify/webhook', {
        data: { url: viaHost(mockServer.getApiUrl(vendorHookPath), 'other-vendor.example') },
      })

      // THEN: it delivers nothing either
      expect([200, 500]).toContain(hookToVendor.status())
      expect(await hitsOn(mockServer, vendorHookPath), 'webhooks delivered to the vendor').toBe(0)

      // CONTROL: the listed partner is reached through the same proxy
      const toPartner = await request.post('/api/automations/shop-fetch/webhook', {
        data: { url: viaPublicLookingHost(mockServer.getApiUrl(partnerPath)) },
      })
      expect(toPartner.status()).toBe(200)
      expect(await hitsOn(mockServer, partnerPath), 'requests that reached the partner').toBe(1)
    }
  )

  test(
    'API-SECURITY-OUTBOUND-SSRF-029: an entry written *. and a domain allows every subdomain of that domain in any case, never the domain itself nor a name that only ends with the same letters',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, mockServer }) => {
      // GIVEN: an operator who allows every subdomain of the partner's domain
      const stamp = Date.now()
      const app = { name: 'atelier-shop', automations: [httpGetAutomation('shop-fetch', 1000)] }
      await startServerWithSchema(app, {
        env: {
          ...enforcedBehindPartnerHop(mockServer).env,
          SOVRIUM_EGRESS_ALLOW_HOSTS: '*.partner.example',
        },
      })
      const fetchVia = async (host: string, path: string): Promise<number> => {
        await mockServer.seedResponse(path, { host })
        const response = await request.post('/api/automations/shop-fetch/webhook', {
          data: { url: viaHost(mockServer.getApiUrl(path), host) },
        })
        expect([200, 500]).toContain(response.status())
        return hitsOn(mockServer, path)
      }

      // WHEN: steps are aimed at two subdomains, one written in capitals
      // THEN: both are reached
      expect(await fetchVia('api.partner.example', `egress-sub-${stamp}`), 'a subdomain').toBe(1)
      expect(
        await fetchVia('EU.API.Partner.Example', `egress-sub-caps-${stamp}`),
        'a deeper subdomain in capitals'
      ).toBe(1)

      // WHEN: steps are aimed at the domain itself and at a look-alike
      // THEN: neither is reached
      expect(await fetchVia('partner.example', `egress-apex-${stamp}`), 'the domain itself').toBe(0)
      expect(
        await fetchVia('evilpartner.example', `egress-lookalike-${stamp}`),
        'a name ending with the same letters'
      ).toBe(0)
    }
  )

  test(
    'API-SECURITY-OUTBOUND-SSRF-030: a redirect from a listed host to a host the egress list does not name is not followed',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, mockServer }) => {
      // GIVEN: the partner, the only listed host, answers one path with a
      // redirect to another public host
      const stamp = Date.now()
      const vendorPath = `egress-redirect-vendor-${stamp}`
      const partnerRedirect = `egress-redirect-partner-${stamp}`
      await mockServer.seedResponse(vendorPath, { leads: ['exfiltrated'] })
      await seedRedirect(
        mockServer,
        partnerRedirect,
        viaHost(mockServer.getApiUrl(vendorPath), 'other-vendor.example')
      )
      await startServerWithSchema(
        { name: 'atelier-shop', automations: [httpGetAutomation('shop-fetch', 1000)] },
        {
          env: {
            ...enforcedBehindPartnerHop(mockServer).env,
            SOVRIUM_EGRESS_ALLOW_HOSTS: PUBLIC_LOOKING_HOST,
          },
        }
      )

      // WHEN: the step fetches the partner's redirecting path
      const response = await request.post('/api/automations/shop-fetch/webhook', {
        data: { url: viaPublicLookingHost(mockServer.getApiUrl(partnerRedirect)) },
      })

      // THEN: the partner was reached, the hop to the other host was not followed
      expect([200, 500]).toContain(response.status())
      expect(await hitsOn(mockServer, partnerRedirect), 'the listed first hop').toBe(1)
      expect(await hitsOn(mockServer, vendorPath), 'requests that reached the vendor').toBe(0)
    }
  )

  test(
    'API-SECURITY-OUTBOUND-SSRF-031: an egress entry wider than one host or one domain refuses to start naming it, and so does a value that lists no host',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: an operator who tried to allow everything, a whole top-level
      // domain, a network, a scheme, a path and a port
      const app = { name: 'atelier-shop', automations: [httpGetAutomation('shop-fetch')] }
      for (const entry of [
        '*',
        '*.com',
        '10.0.0.0/8',
        'https://api.partner.example',
        'api.partner.example/v1',
        'api.partner.example:443',
      ]) {
        // WHEN: the server starts with that entry beside a valid one
        const refusal = await bootRefusal(
          startServerWithSchema(app, {
            env: { ...ENFORCED.env, SOVRIUM_EGRESS_ALLOW_HOSTS: `${PUBLIC_LOOKING_HOST},${entry}` },
          })
        )

        // THEN: it refuses, and one line names the variable and the entry
        expect(refusal, `"${entry}" should refuse to start`).toBeDefined()
        const line = (refusal ?? '')
          .split('\n')
          .find(
            (candidate) =>
              candidate.includes('SOVRIUM_EGRESS_ALLOW_HOSTS') && candidate.includes(`"${entry}"`)
          )
        expect(line, `no error line names "${entry}"`).toBeDefined()
      }

      // WHEN: the variable is set to nothing but separators
      const empty = await bootRefusal(
        startServerWithSchema(app, { env: { ...ENFORCED.env, SOVRIUM_EGRESS_ALLOW_HOSTS: ' , ' } })
      )
      // THEN: it refuses rather than read as "allow nothing" or "allow all"
      expect(empty, 'a list of no host should refuse to start').toBeDefined()
      expect(empty).toMatch(/SOVRIUM_EGRESS_ALLOW_HOSTS[^\n]*no host/)

      // CONTROL: the valid entries alone start
      const valid = await bootRefusal(
        startServerWithSchema(app, {
          env: {
            ...ENFORCED.env,
            SOVRIUM_EGRESS_ALLOW_HOSTS: `${PUBLIC_LOOKING_HOST},*.partner.example`,
          },
        })
      )
      expect(valid).toBeUndefined()
    }
  )

  test(
    'API-SECURITY-OUTBOUND-SSRF-032: with SOVRIUM_EGRESS_PROXY set, an outbound request leaves through that proxy',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, mockServer }) => {
      // GIVEN: an instance whose outbound traffic must leave from one fixed
      // address: the operator declares the egress proxy, here the mock
      // server, and no HTTP_PROXY. `partner-hop.example` resolves nowhere, so
      // only the declared proxy can carry a request for it.
      const sinkPath = `egress-proxy-${Date.now()}`
      await mockServer.seedResponse(sinkPath, { status: 'paid' })
      await startServerWithSchema(
        { name: 'atelier-shop', automations: [httpGetAutomation('shop-fetch', 1000)] },
        {
          env: {
            ...ENFORCED.env,
            SOVRIUM_EGRESS_PROXY: new URL(mockServer.getApiUrl('')).origin,
            HTTP_PROXY: '',
            http_proxy: '',
          },
        }
      )

      // WHEN: the step fetches the partner
      const response = await request.post('/api/automations/shop-fetch/webhook', {
        data: { url: viaPublicLookingHost(mockServer.getApiUrl(sinkPath)) },
      })

      // THEN: the request arrived through the declared proxy
      expect(response.status()).toBe(200)
      expect(await hitsOn(mockServer, sinkPath), 'requests the declared proxy delivered').toBe(1)
    }
  )

  test(
    'API-SECURITY-OUTBOUND-SSRF-033: a declared egress proxy that cannot be reached fails the step and sends nothing, neither directly nor through HTTP_PROXY, and its password never reaches the output',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
      serverOutput,
    }) => {
      // GIVEN: an instance whose declared egress proxy is down (nothing listens
      // on port 9), while HTTP_PROXY still points at a proxy that works
      const stamp = Date.now()
      const sinkPath = `egress-proxy-down-${stamp}`
      const controlPath = `egress-proxy-down-control-${stamp}`
      await mockServer.seedResponse(sinkPath, { status: 'paid' })
      await mockServer.seedResponse(controlPath, { status: 'paid' })
      const app = {
        name: 'atelier-shop',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        automations: [httpGetAutomation('shop-fetch', 1000)],
      }
      await startServerWithSchema(app, {
        env: {
          ...enforcedBehindPartnerHop(mockServer).env,
          SOVRIUM_EGRESS_PROXY: 'http://egress:s3cr3t-pass@127.0.0.1:9',
        },
      })
      await createAuthenticatedAdmin()
      const before = serverOutput().length

      // WHEN: the step fetches the partner
      const response = await request.post('/api/automations/shop-fetch/webhook', {
        data: { url: viaPublicLookingHost(mockServer.getApiUrl(sinkPath)) },
      })

      // THEN: nothing reached the partner by any other road, and the step failed
      expect([200, 500]).toContain(response.status())
      const run = await runDetail(request, response)
      expect(run.steps.find((step) => step.name === 'fetchUrl')?.status).toBe('failed')
      expect(await hitsOn(mockServer, sinkPath), 'requests sent around the proxy').toBe(0)

      // AND: the proxy's password is in no line the server printed
      expect(serverOutput().slice(before)).not.toContain('s3cr3t-pass')

      // CONTROL: without the declared proxy, the same step reaches the partner
      // through HTTP_PROXY, so the zero above is the declared proxy's doing
      await startServerWithSchema(app, {
        ...enforcedBehindPartnerHop(mockServer),
        freshDatabase: true,
      })
      const control = await request.post('/api/automations/shop-fetch/webhook', {
        data: { url: viaPublicLookingHost(mockServer.getApiUrl(controlPath)) },
      })
      expect(control.status()).toBe(200)
      expect(await hitsOn(mockServer, controlPath), 'requests through HTTP_PROXY').toBe(1)
    }
  )

  test(
    'API-SECURITY-OUTBOUND-SSRF-034: a SOVRIUM_EGRESS_PROXY that is not an http or https URL of a host refuses to start, naming the variable and hiding any password',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      const app = { name: 'atelier-shop', automations: [httpGetAutomation('shop-fetch')] }
      for (const value of [
        'socks5://proxy.internal:1080',
        'proxy.internal:3128',
        'http://proxy.internal:3128/egress',
        'ftp://egress:s3cr3t-pass@proxy.internal:21',
      ]) {
        // GIVEN: an operator who wrote a proxy address the engine cannot use as written
        // WHEN: the server starts
        const refusal = await bootRefusal(
          startServerWithSchema(app, { env: { ...ENFORCED.env, SOVRIUM_EGRESS_PROXY: value } })
        )

        // THEN: it refuses, naming the variable, and never prints a password
        expect(refusal, `"${value}" should refuse to start`).toBeDefined()
        expect(refusal).toContain('SOVRIUM_EGRESS_PROXY')
        expect(refusal).not.toContain('s3cr3t-pass')
      }

      // CONTROL: an http proxy with credentials starts
      const valid = await bootRefusal(
        startServerWithSchema(app, {
          env: {
            ...ENFORCED.env,
            SOVRIUM_EGRESS_PROXY: 'http://egress:s3cr3t-pass@127.0.0.1:3128',
          },
        })
      )
      expect(valid).toBeUndefined()
    }
  )

  test(
    'API-SECURITY-OUTBOUND-SSRF-035: with SOVRIUM_EGRESS_ALLOW_HOSTS set, an MCP server declared on a host the list does not name receives nothing and is reported refused, while a server on a listed host connects',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a company registry served over MCP on 127.0.0.1, declared for
      // the agents, on an instance whose egress list names its payment partner only
      const registry = await startFakeMcpServer({ tools: [COMPANY_LOOKUP_TOOL] })
      try {
        await startServerWithSchema(mcpOperatorApp, {
          env: {
            MCP_CLIENT_SERVERS: `registry=${registry.url}`,
            SOVRIUM_EGRESS_ALLOW_HOSTS: PUBLIC_LOOKING_HOST,
          },
        })
        await createAuthenticatedAdmin()

        // WHEN: the MCP client evaluates the declared server
        const status = await mcpServerStatus(request, 'registry', 'refused')

        // THEN: it is refused because its host is not on the list, and the
        // server heard nothing
        expect(String(status['reason'])).toMatch(/not allowed/i)
        expect(registry.requests(), 'requests that reached the MCP server').toEqual([])

        // CONTROL: once the list names its host, the same server connects
        await startServerWithSchema(mcpOperatorApp, {
          freshDatabase: true,
          env: {
            MCP_CLIENT_SERVERS: `registry=${registry.url}`,
            SOVRIUM_EGRESS_ALLOW_HOSTS: `${PUBLIC_LOOKING_HOST},127.0.0.1`,
          },
        })
        await createAuthenticatedAdmin()
        await mcpServerStatus(request, 'registry', 'connected')
        expect(registry.methods()).toContain('initialize')
      } finally {
        await registry.close()
      }
    }
  )

  test(
    'API-SECURITY-OUTBOUND-SSRF-036: with SOVRIUM_EGRESS_PROXY set, the MCP client sends its requests to a declared server through that proxy, and nothing directly when the proxy cannot carry them',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a company registry served over MCP, declared for the agents, on
      // an instance whose outbound traffic must leave through the operator's
      // proxy, here a listener that records each request and carries none (502)
      const registry = await startFakeMcpServer({ tools: [COMPANY_LOOKUP_TOOL] })
      const proxy = await startRecordingProxy()
      try {
        await startServerWithSchema(mcpOperatorApp, {
          env: {
            MCP_CLIENT_SERVERS: `registry=${registry.url}`,
            SOVRIUM_EGRESS_PROXY: proxy.url,
            HTTP_PROXY: '',
            http_proxy: '',
          },
        })
        await createAuthenticatedAdmin()

        // WHEN: the MCP client opens its session with the declared server
        const status = await mcpServerStatus(request, 'registry', /^(unavailable|error)$/)

        // THEN: the request went to the proxy, for the registry's address
        const registryHost = new URL(registry.url).host
        expect(
          proxy.requestLines().some((line) => line.includes(registryHost)),
          `the proxy saw a request for ${registryHost}`
        ).toBe(true)

        // AND: the proxy carried nothing, so nothing reached the registry, and
        // the client did not go round the proxy to reach it directly
        expect(registry.requests(), 'requests that reached the MCP server').toEqual([])
        expect(status['status']).not.toBe('connected')
      } finally {
        await registry.close()
        await proxy.close()
      }
    }
  )

  test(
    'API-SECURITY-OUTBOUND-SSRF-037: an address is judged by the network it reaches, whatever its spelling',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mockServer }) => {
      // GIVEN: an internal endpoint holding something only the server itself
      // should read, an http action whose URL comes from the caller, and the
      // guard ON. `relay-sidecar.test` resolves to `2002:7f00:1::`, the 6to4
      // address whose embedded IPv4 address is 127.0.0.1. No test machine
      // routes a 6to4 address, so every request for a name or for that literal
      // leaves through the mock server acting as `HTTP_PROXY`: one the guard
      // lets through is delivered there and counted (see "-015 TO -020").
      const sixToFourLoopback = '2002:7f00:1::'
      const relayHost = 'relay-sidecar.test'
      const literalPath = `six-to-four-literal-${Date.now()}`
      const resolvedPath = `six-to-four-resolved-${Date.now()}`
      const permittedPath = `six-to-four-permitted-${Date.now()}`
      await mockServer.seedResponse(literalPath, { apiKey: 'internal-only' })
      await mockServer.seedResponse(resolvedPath, { apiKey: 'internal-only' })
      await mockServer.seedResponse(permittedPath, { invoices: 3 })
      await startServerWithSchema(
        {
          name: 'ssrf-six-to-four-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [httpGetAutomation('ssrf-http-six-to-four', 1000)],
        },
        {
          env: {
            ...enforcedBehindPartnerHop(mockServer).env,
            SOVRIUM_TEST_RESOLVE_HOST: `${relayHost}=${sixToFourLoopback}`,
          },
        }
      )
      await createAuthenticatedAdmin()

      // WHEN: the caller aims the action at the 6to4 address written as a
      // literal, and then at the name that resolves to it.
      const literal = await request.post('/api/automations/ssrf-http-six-to-four/webhook', {
        data: { url: viaHost(mockServer.getApiUrl(literalPath), `[${sixToFourLoopback}]`) },
      })
      const resolved = await request.post('/api/automations/ssrf-http-six-to-four/webhook', {
        data: { url: viaHost(mockServer.getApiUrl(resolvedPath), relayHost) },
      })

      // THEN: neither request was sent, and each run names the refusal.
      expect([200, 500]).toContain(literal.status())
      expect(await hitsOn(mockServer, literalPath), 'requests sent to the 6to4 literal').toBe(0)
      expect(await runText(request, literal)).toMatch(SSRF_BLOCK_RE)
      expect([200, 500]).toContain(resolved.status())
      expect(await hitsOn(mockServer, resolvedPath), 'requests sent to the resolved name').toBe(0)
      expect(await runText(request, resolved)).toMatch(SSRF_BLOCK_RE)

      // CONTROL: the same step on the same server, aimed at a host the guard
      // permits, IS delivered through the same proxy, so the zeros above are
      // the guard's refusals and not a proxy that delivers nothing.
      const permitted = await request.post('/api/automations/ssrf-http-six-to-four/webhook', {
        data: { url: viaPublicLookingHost(mockServer.getApiUrl(permittedPath)) },
      })
      expect(permitted.status()).toBe(200)
      expect(await hitsOn(mockServer, permittedPath), 'requests sent to the permitted host').toBe(1)
    }
  )

  test(
    'API-SECURITY-OUTBOUND-SSRF-038: a client id metadata address that resolves to a private network is never dialled, even with the private-outbound opt-out on, unless the operator lists that host and port',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: an app with MCP on, which reads a client's metadata document
      // from the https address the client names as its id. Anyone can name
      // one, signed in or not, so this fetch is the anonymous kind: the
      // operator's blanket private-outbound opt-out, written for addresses the
      // app's own author configures, must not open it. `ledger-sidecar.test`
      // resolves to loopback, where a listener counts every connection.
      const listener = await startConnectionCounter()
      const host = 'ledger-sidecar.test'
      const clientId = `https://${host}:${listener.port}/oauth/client-metadata`
      const authorize = async () => {
        const params = new URLSearchParams({
          response_type: 'code',
          client_id: clientId,
          redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
          scope: 'openid',
          code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
          code_challenge_method: 'S256',
        })
        return request.get(`/api/auth/oauth2/authorize?${params.toString()}`, { maxRedirects: 0 })
      }
      const app = {
        name: 'ssrf-cimd-app',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
      }
      try {
        await startServerWithSchema(app, {
          env: {
            MCP_ENABLED: 'true',
            SOVRIUM_TEST_RESOLVE_HOST: `${host}=127.0.0.1`,
            SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1',
          },
        })
        await createAuthenticatedMember({ email: 'margaux@ssrf-cimd.example' })

        // WHEN: a client names that address as its id
        const refused = await authorize()

        // THEN: the client is refused and the private address heard nothing
        expect(refused.status()).toBe(400)
        expect(await refused.json()).toMatchObject({ error: 'invalid_client' })
        expect(listener.connections(), 'connections to the private address').toBe(0)

        // CONTROL: with that one host and port listed by the operator (and the
        // blanket opt-out off), the same request IS dialled — so the zero above
        // is the guard refusing, not a fetch that never happens
        await startServerWithSchema(app, {
          freshDatabase: true,
          env: {
            MCP_ENABLED: 'true',
            SOVRIUM_TEST_RESOLVE_HOST: `${host}=127.0.0.1`,
            SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '',
            SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: `${host}:${listener.port}`,
          },
        })
        await createAuthenticatedMember({ email: 'margaux@ssrf-cimd.example' })
        await authorize()
        expect(listener.connections(), 'connections to the listed host').toBeGreaterThanOrEqual(1)
      } finally {
        await listener.close()
      }
    }
  )

  test(
    'API-SECURITY-OUTBOUND-SSRF-039: with SOVRIUM_EGRESS_ALLOW_HOSTS set, a client id metadata address on a host the list does not name is never dialled, while the same address on a listed host is',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: an app with MCP on whose operator allows outbound calls to
      // `claude.ai` only. `ledger-sidecar.test` resolves to loopback, where a
      // listener counts every connection, and its host and port are listed as
      // the one private address the app may reach, so the egress list is the
      // only thing left that can refuse it
      const listener = await startConnectionCounter()
      const host = 'ledger-sidecar.test'
      const clientId = `https://${host}:${listener.port}/oauth/client-metadata`
      const authorize = () =>
        request.get(
          `/api/auth/oauth2/authorize?${new URLSearchParams({
            response_type: 'code',
            client_id: clientId,
            redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
            scope: 'openid',
            code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
            code_challenge_method: 'S256',
          }).toString()}`,
          { maxRedirects: 0 }
        )
      const app = {
        name: 'ssrf-cimd-app',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
      }
      const envAllowing = (allowHosts: string) => ({
        MCP_ENABLED: 'true',
        SOVRIUM_TEST_RESOLVE_HOST: `${host}=127.0.0.1`,
        SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: `${host}:${listener.port}`,
        SOVRIUM_EGRESS_ALLOW_HOSTS: allowHosts,
      })
      try {
        await startServerWithSchema(app, { env: envAllowing('claude.ai') })
        await createAuthenticatedMember({ email: 'margaux@ssrf-cimd.example' })

        // WHEN: a client names an address on a host the egress list leaves out
        const refused = await authorize()

        // THEN: the client is refused, and the host heard nothing
        expect(refused.status()).toBe(400)
        expect(await refused.json()).toMatchObject({ error: 'invalid_client' })
        expect(listener.connections(), 'connections to the unlisted host').toBe(0)

        // CONTROL: with that host added to the egress list, the same request IS
        // dialled — so the zero above is the list refusing, not a fetch that
        // never happens
        await startServerWithSchema(app, {
          freshDatabase: true,
          env: envAllowing(`claude.ai,${host}`),
        })
        await createAuthenticatedMember({ email: 'margaux@ssrf-cimd.example' })
        await authorize()
        expect(listener.connections(), 'connections to the listed host').toBeGreaterThanOrEqual(1)
      } finally {
        await listener.close()
      }
    }
  )

  test(
    'API-SECURITY-OUTBOUND-SSRF-REGRESSION: every URL-accepting surface refuses a caller-supplied blocked host',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      mockServer,
      serverOutput,
    }) => {
      test.setTimeout(360_000)

      const sinkPath = `ssrf-regression-sink-${Date.now()}`
      await mockServer.seedResponse(sinkPath, { ok: true })

      await startServerWithSchema(
        {
          name: 'ssrf-regression-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [webhookAutomation('ssrf-webhook-regression')],
        },
        { env: { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '' } }
      )
      await createAuthenticatedAdmin()

      await test.step('API-SECURITY-OUTBOUND-SSRF-001: webhook to link-local is blocked', async () => {
        const response = await request.post('/api/automations/ssrf-webhook-regression/webhook', {
          data: { url: METADATA_URL },
        })
        expect([200, 500]).toContain(response.status())
        expect(await runText(request, response)).toMatch(SSRF_BLOCK_RE)
      })

      await test.step('API-SECURITY-OUTBOUND-SSRF-002: webhook to RFC1918 is blocked', async () => {
        const response = await request.post('/api/automations/ssrf-webhook-regression/webhook', {
          data: { url: RFC1918_URL },
        })
        expect([200, 500]).toContain(response.status())
        expect(await runText(request, response)).toMatch(SSRF_BLOCK_RE)
      })

      await test.step('API-SECURITY-OUTBOUND-SSRF-003: webhook to a loopback sink sends nothing', async () => {
        const response = await request.post('/api/automations/ssrf-webhook-regression/webhook', {
          data: { url: mockServer.getApiUrl(sinkPath) },
        })
        expect([200, 500]).toContain(response.status())
        const requests = await mockServer.getApiRequests()
        expect(requests.filter((r) => r.path.includes(sinkPath))).toHaveLength(0)
      })

      await test.step('API-SECURITY-OUTBOUND-SSRF-004: an ai action carrying a baseUrl is refused at boot', async () => {
        await expect(
          startServerWithSchema({
            name: 'ssrf-regression-ai-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [
              {
                name: 'ssrf-ai-regression',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'generate',
                    type: 'ai',
                    operator: 'generate',
                    props: {
                      prompt: 'summarise this',
                      baseUrl: '{{trigger.data.baseUrl}}',
                    },
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow(/baseUrl/)
      })

      await test.step('API-SECURITY-OUTBOUND-SSRF-005: file/transformImage makes no outbound request', async () => {
        // Booted WITHOUT the env override so loopback is reachable: if
        // transformImage ever did fetch, it would succeed here, which is
        // exactly the condition under which this step must fail.
        const transformPath = `ssrf-regression-transform-${Date.now()}`
        await mockServer.seedResponse(transformPath, { ok: true })

        await startServerWithSchema({
          name: 'ssrf-regression-transform-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [
            {
              name: 'ssrf-transform-regression',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'transform',
                  type: 'file',
                  operator: 'transformImage',
                  props: { source: '{{trigger.data.url}}', width: 64 },
                },
              ],
            },
          ],
        })
        await createAuthenticatedAdmin()

        const response = await request.post('/api/automations/ssrf-transform-regression/webhook', {
          data: { url: mockServer.getApiUrl(transformPath) },
        })
        expect([200, 500]).toContain(response.status())
        const requests = await mockServer.getApiRequests()
        expect(requests.filter((r) => r.path.includes(transformPath))).toHaveLength(0)
      })

      // story 2: the guard itself, held under API-SECURITY-OUTBOUND-SSRF-REGRESSION-3
      {
        const { mappedSink, httpEntry, hookEntry, callEntry, internal } =
          await test.step('API-SECURITY-OUTBOUND-SSRF-REGRESSION-3: no spelling of an address, redirect or endless answer gets an outbound request past the guard', async () => {
            const stamp = Date.now()
            const mappedSink = `reg-mapped-sink-${stamp}`
            const httpEntry = `reg-http-entry-${stamp}`
            const hookEntry = `reg-hook-entry-${stamp}`
            const callEntry = `reg-call-entry-${stamp}`
            const internal = `reg-internal-${stamp}`
            await mockServer.seedResponse(mappedSink, { apiKey: 'internal-only' })
            await mockServer.seedResponse(internal, { apiKey: 'internal-only' })
            await seedRedirect(mockServer, httpEntry, mockServer.getApiUrl(internal))
            await seedRedirect(mockServer, hookEntry, mockServer.getApiUrl(internal))
            await seedRedirect(mockServer, callEntry, mockServer.getApiUrl(internal))

            await startServerWithSchema(
              {
                name: 'ssrf-regression-2-app',
                auth: { strategies: [{ type: 'emailAndPassword' }] },
                tables: [
                  {
                    id: 1,
                    name: 'orders',
                    fields: [{ id: 1, name: 'total', type: 'decimal', required: true }],
                    webhooks: [
                      {
                        name: 'fulfilment',
                        url: viaPublicLookingHost(mockServer.getApiUrl(hookEntry)),
                        events: ['create'],
                        retry: { maxAttempts: 0 },
                      },
                    ],
                  },
                ],
                connections: [
                  {
                    name: 'invoicing',
                    type: 'bearer',
                    props: { token: 'inv_live_atelier_marceau' },
                    baseUrl: viaPublicLookingHost(mockServer.getApiUrl('').replace(/\/$/, '')),
                    operations: [{ name: 'get-invoices', method: 'GET', path: `/${callEntry}` }],
                  },
                ],
                automations: [
                  httpGetAutomation('ssrf-reg2-http', 1000),
                  {
                    name: 'ssrf-reg2-connection',
                    trigger: { type: 'manual' },
                    actions: [
                      {
                        name: 'fetchInvoices',
                        type: 'connection',
                        operator: 'call',
                        props: { connection: 'invoicing', operation: 'get-invoices' },
                      },
                    ],
                  },
                ],
              },
              { ...enforcedBehindPartnerHop(mockServer), freshDatabase: true }
            )
            await createAuthenticatedAdmin()
            return { mappedSink, httpEntry, hookEntry, callEntry, internal }
          })

        await test.step('API-SECURITY-OUTBOUND-SSRF-007: an IPv4-mapped loopback literal is refused', async () => {
          const response = await request.post('/api/automations/ssrf-reg2-http/webhook', {
            data: { url: viaIpv4MappedLiteral(mockServer.getApiUrl(mappedSink)) },
          })
          expect([200, 500]).toContain(response.status())
          expect(await hitsOn(mockServer, mappedSink)).toBe(0)
          expect(await runText(request, response)).toMatch(SSRF_BLOCK_RE)
        })

        await test.step('API-SECURITY-OUTBOUND-SSRF-008: the http action does not follow a redirect to loopback', async () => {
          const response = await request.post('/api/automations/ssrf-reg2-http/webhook', {
            data: { url: viaPublicLookingHost(mockServer.getApiUrl(httpEntry)) },
          })
          expect([200, 500]).toContain(response.status())
          expect(await hitsOn(mockServer, httpEntry)).toBe(1)
          expect(await hitsOn(mockServer, internal)).toBe(0)
          expect(await runText(request, response)).toMatch(SSRF_BLOCK_RE)
        })

        await test.step('API-SECURITY-OUTBOUND-SSRF-009: a table webhook does not follow a redirect to loopback', async () => {
          const created = await request.post('/api/tables/orders/records', {
            data: { fields: { total: 1240 } },
          })
          expect(created.status()).toBe(201)
          await expect
            .poll(async () => {
              const list = await request.get('/api/tables/orders/webhooks/fulfilment/deliveries')
              return ((await list.json()) as { deliveries: unknown[] }).deliveries.length
            })
            .toBeGreaterThan(0)
          expect(await hitsOn(mockServer, hookEntry)).toBe(1)
          expect(await hitsOn(mockServer, internal)).toBe(0)
          const list = await request.get('/api/tables/orders/webhooks/fulfilment/deliveries')
          const [delivery] = (
            (await list.json()) as {
              deliveries: Array<{ status: string; error: string | null }>
            }
          ).deliveries
          expect(delivery?.status).toBe('failed')
          expect(String(delivery?.error)).toMatch(SSRF_BLOCK_RE)
        })

        await test.step('API-SECURITY-OUTBOUND-SSRF-010: a connection operation does not follow a redirect to loopback', async () => {
          const triggered = await request.post('/api/automations/ssrf-reg2-connection/trigger')
          expect(triggered.status()).toBe(200)
          expect(await hitsOn(mockServer, callEntry)).toBe(1)
          expect(await hitsOn(mockServer, internal)).toBe(0)
          const run = await runDetail(request, triggered)
          const step = run.steps.find((s) => s.name === 'fetchInvoices')
          expect(step?.status).toBe('failed')
          expect(String(step?.error)).toMatch(SSRF_BLOCK_RE)
        })

        await test.step('API-SECURITY-OUTBOUND-SSRF-011: a carrier-grade NAT literal is refused', async () => {
          const response = await request.post('/api/automations/ssrf-reg2-http/webhook', {
            data: { url: 'http://100.100.100.200/latest/meta-data/' },
          })
          expect([200, 500]).toContain(response.status())
          expect(await runText(request, response)).toMatch(SSRF_BLOCK_RE)
        })

        await test.step('API-SECURITY-OUTBOUND-SSRF-021: a refused request is logged once at warning level, naming its host but never its path or query', async () => {
          const before = serverOutput().length
          const response = await request.post('/api/automations/ssrf-reg2-http/webhook', {
            data: { url: `${mockServer.getApiUrl(mappedSink)}?token=s3cr3t-poll-token` },
          })
          const { id: runId } = (await response.json()) as { readonly id: string }
          expect(await hitsOn(mockServer, mappedSink)).toBe(0)
          const refusalLines = (): readonly string[] =>
            serverOutput()
              .slice(before)
              .split('\n')
              .filter((line) => line.includes('ssrf-reg2-http') && line.includes('127.0.0.1'))
          await expect.poll(() => refusalLines().length, { timeout: 5000 }).toBe(1)
          const [line = ''] = refusalLines()
          expect(line).toMatch(/warn|⚠/i)
          expect(line).toContain('private-host')
          expect(line).toContain(runId)
          expect(line).toContain('fetchUrl')
          expect(line).not.toContain(mappedSink)
          expect(line).not.toContain('s3cr3t-poll-token')
        })

        await test.step('API-SECURITY-OUTBOUND-SSRF-012: a response body is read up to the cap, not to its end', async () => {
          // Rebooted with the opt-out INHERITED: the endless host is on loopback.
          const host = await startEndlessBodyHost()
          try {
            await startServerWithSchema(
              {
                name: 'body-cap-app',
                auth: { strategies: [{ type: 'emailAndPassword' }] },
                automations: [httpGetAutomation('read-export')],
              },
              { freshDatabase: true }
            )
            await createAuthenticatedAdmin()
            const response = await request.post('/api/automations/read-export/webhook', {
              data: { url: `${host.origin}/exports/ledger.csv` },
              timeout: 30_000,
            })
            expect(response.status()).toBe(200)
            const run = await runDetail(request, response)
            const answer = run.steps.find((s) => s.name === 'fetchUrl')?.output?.['response'] as
              | { readonly status?: number; readonly body?: string; readonly truncated?: boolean }
              | undefined
            expect(answer?.status).toBe(200)
            expect(answer?.truncated).toBe(true)
            expect(answer?.body?.length).toBe(RESPONSE_BODY_CAP)
            await expect.poll(() => host.abandoned()).toBe(true)
          } finally {
            await host.stop()
          }
        })
      }

      // story: API-SECURITY-OUTBOUND-SSRF-REGRESSION-2 — the flag is value-keyed
      {
        const app = {
          name: 'ssrf-flag-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] as const },
          automations: [webhookAutomation('ssrf-flag-sink')],
        }

        await test.step('API-SECURITY-OUTBOUND-SSRF-REGRESSION-2: the private-outbound flag accepts only 1 or true — API-SECURITY-OUTBOUND-SSRF-006: 0, false and yes refuse to start; true delivers to loopback', async () => {
          for (const value of ['0', 'false', 'yes']) {
            const refusal = await bootRefusal(
              startServerWithSchema(app, { env: { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: value } })
            )
            expectFlagRefusal(refusal, 'SOVRIUM_ALLOW_PRIVATE_OUTBOUND', value)
          }
          const allowedPath = `ssrf-flag-true-regression-${Date.now()}`
          await mockServer.seedResponse(allowedPath, { ok: true })
          await startServerWithSchema(app, {
            env: { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: 'true' },
            freshDatabase: true,
          })
          await createAuthenticatedAdmin()
          const delivered = await request.post('/api/automations/ssrf-flag-sink/webhook', {
            data: { url: mockServer.getApiUrl(allowedPath) },
          })
          expect(delivered.status()).toBe(200)
          const recorded = await mockServer.waitForApiRequest((r) => r.path.includes(allowedPath))
          expect(recorded.path).toContain(allowedPath)
        })
      }

      // story: API-SECURITY-OUTBOUND-SSRF-REGRESSION-4 — the .localhost zone is loopback
      {
        const { sink, entry, hopSink } =
          await test.step('API-SECURITY-OUTBOUND-SSRF-REGRESSION-4: a .localhost name is loopback to the guard', async () => {
            const stamp = Date.now()
            const sink = `reg4-sidecar-${stamp}`
            const entry = `reg4-entry-${stamp}`
            const hopSink = `reg4-hop-${stamp}`
            await mockServer.seedResponse(sink, { apiKey: 'internal-only' })
            await mockServer.seedResponse(hopSink, { apiKey: 'internal-only' })
            await seedRedirect(
              mockServer,
              entry,
              mockServer.getApiUrl(hopSink).replace('://127.0.0.1:', '://Ollama.LOCALHOST.:')
            )
            await startServerWithSchema(
              {
                name: 'ssrf-dot-localhost-app',
                auth: { strategies: [{ type: 'emailAndPassword' }] },
                automations: [httpGetAutomation('ssrf-dot-localhost', 1000)],
              },
              { ...enforcedBehindPartnerHop(mockServer), freshDatabase: true }
            )
            await createAuthenticatedAdmin()
            return { sink, entry, hopSink }
          })

        await test.step('API-SECURITY-OUTBOUND-SSRF-013: a .localhost name is refused as a first URL and as a redirect hop', async () => {
          const direct = await request.post('/api/automations/ssrf-dot-localhost/webhook', {
            data: {
              url: mockServer
                .getApiUrl(sink)
                .replace('://127.0.0.1:', '://ssrf-sidecar.localhost:'),
            },
          })
          expect([200, 500]).toContain(direct.status())
          expect(await hitsOn(mockServer, sink)).toBe(0)
          expect(await runText(request, direct)).toMatch(SSRF_BLOCK_RE)
          const redirected = await request.post('/api/automations/ssrf-dot-localhost/webhook', {
            data: { url: viaPublicLookingHost(mockServer.getApiUrl(entry)) },
          })
          expect(await hitsOn(mockServer, entry)).toBe(1)
          expect(await hitsOn(mockServer, hopSink)).toBe(0)
          expect(await runText(request, redirected)).toMatch(SSRF_BLOCK_RE)
        })
      }

      await test.step('API-SECURITY-OUTBOUND-SSRF-014: init --from-bundle refuses a loopback source before dialling it, and dials it under the opt-out', async () => {
        const listener = await startConnectionCounter()
        const workspace = await mkdtemp(join(tmpdir(), 'sovrium-ssrf-bundle-reg-'))
        const target = join(workspace, 'atelier-crm')
        const url = `https://127.0.0.1:${listener.port}/starter.tar.gz`
        try {
          const refused = await captureCliCommand('init', ['--from-bundle', url, target], {
            env: { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '', SOVRIUM_ALLOW_INSECURE: '' },
            timeout: 60_000,
          })
          expect(refused.exitCode).not.toBe(0)
          expect(`${refused.stdout}\n${refused.stderr}`).toMatch(/blocked|SSRF|loopback/i)
          expect(listener.connections()).toBe(0)
          const reached = await captureCliCommand('init', ['--from-bundle', url, target], {
            env: { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1' },
            timeout: 60_000,
          })
          expect(reached.exitCode).not.toBe(0)
          expect(listener.connections()).toBeGreaterThanOrEqual(1)
          expect(await readdir(workspace)).toEqual([])
        } finally {
          await listener.close()
          await rm(workspace, { recursive: true, force: true })
        }
      })

      // story: a name is judged by what it resolves to — one server under the
      // test resolver serves -015 to -019 and -037, then the opt-out control and -020
      {
        const stamp = Date.now()
        const paths = {
          http: `reg-resolved-http-${stamp}`,
          entry: `reg-resolved-entry-${stamp}`,
          internal: `reg-resolved-internal-${stamp}`,
          webhook: `reg-resolved-webhook-${stamp}`,
          fulfilment: `reg-resolved-fulfilment-${stamp}`,
          invoices: `reg-resolved-invoices-${stamp}`,
          token: `reg-resolved-token-${stamp}`,
          payables: `reg-resolved-payables-${stamp}`,
          publicSink: `reg-resolved-public-${stamp}`,
          sixToFourLiteral: `reg-six-to-four-literal-${stamp}`,
          sixToFourResolved: `reg-six-to-four-resolved-${stamp}`,
          sixToFourPermitted: `reg-six-to-four-permitted-${stamp}`,
        }
        const resolvedApp = {
          name: 'ssrf-resolved-regression-app',
          auth: { strategies: [{ type: 'emailAndPassword' as const }] },
          tables: [
            {
              id: 1,
              name: 'orders',
              fields: [{ id: 1, name: 'total', type: 'decimal' as const, required: true }],
              webhooks: [
                {
                  name: 'fulfilment',
                  url: viaResolvedLoopbackHost(mockServer.getApiUrl(paths.fulfilment)),
                  events: ['create' as const],
                  retry: { maxAttempts: 0 },
                },
              ],
            },
          ],
          connections: [
            {
              name: 'invoicing',
              type: 'bearer' as const,
              props: { token: 'inv_live_atelier_marceau' },
              baseUrl: viaResolvedLoopbackHost(mockServer.getApiUrl('').replace(/\/$/, '')),
              operations: [
                { name: 'get-invoices', method: 'GET' as const, path: `/${paths.invoices}` },
              ],
            },
            {
              name: 'spendesk',
              type: 'tokenExchange' as const,
              baseUrl: viaPublicLookingHost(mockServer.getApiUrl('')),
              props: {
                tokenUrl: viaResolvedLoopbackHost(mockServer.getApiUrl(paths.token)),
                body: {
                  client_id: 'atelier-spendesk-id',
                  client_secret: 'atelier-spendesk-secret',
                },
              },
            },
          ],
          automations: [
            httpGetAutomation('reg-resolved-http', 1000),
            webhookAutomation('reg-resolved-webhook'),
            {
              name: 'reg-resolved-invoices',
              trigger: { type: 'manual' as const },
              actions: [
                {
                  name: 'fetchInvoices',
                  type: 'connection' as const,
                  operator: 'call' as const,
                  props: { connection: 'invoicing', operation: 'get-invoices' },
                },
              ],
            },
            {
              name: 'reg-resolved-payables',
              trigger: { type: 'manual' as const },
              actions: [
                {
                  name: 'fetchPayables',
                  type: 'http' as const,
                  operator: 'get' as const,
                  props: {
                    url: viaPublicLookingHost(mockServer.getApiUrl(paths.payables)),
                    connection: 'spendesk',
                  },
                },
              ],
            },
          ],
        }

        await test.step('API-SECURITY-OUTBOUND-SSRF-015: an http action aimed at a name resolving to loopback is refused', async () => {
          await mockServer.seedResponse(paths.http, { apiKey: 'internal-only' })
          await mockServer.seedResponse(paths.internal, { apiKey: 'internal-only' })
          await mockServer.seedResponse(paths.webhook, { ok: true })
          await mockServer.seedResponse(paths.fulfilment, { received: true })
          await mockServer.seedResponse(paths.invoices, { invoices: [] })
          await mockServer.seedResponse(paths.token, {
            access_token: 'spk_live_atelier',
            expires_in: 1200,
          })
          await mockServer.seedResponse(paths.payables, { payables: [] })
          await seedRedirect(
            mockServer,
            paths.entry,
            viaResolvedLoopbackHost(mockServer.getApiUrl(paths.internal))
          )
          await startServerWithSchema(resolvedApp, {
            ...resolvingToLoopback(mockServer),
            freshDatabase: true,
          })
          await createAuthenticatedAdmin()
          const blocked = await request.post('/api/automations/reg-resolved-http/webhook', {
            data: { url: viaResolvedLoopbackHost(mockServer.getApiUrl(paths.http)) },
          })
          expect([200, 500]).toContain(blocked.status())
          expect(await hitsOn(mockServer, paths.http)).toBe(0)
          expect(await runText(request, blocked)).toMatch(SSRF_BLOCK_RE)
        })

        await test.step('API-SECURITY-OUTBOUND-SSRF-016: a redirect to a name resolving to loopback is not followed', async () => {
          const response = await request.post('/api/automations/reg-resolved-http/webhook', {
            data: { url: viaPublicLookingHost(mockServer.getApiUrl(paths.entry)) },
          })
          expect([200, 500]).toContain(response.status())
          expect(await hitsOn(mockServer, paths.entry)).toBe(1)
          expect(await hitsOn(mockServer, paths.internal)).toBe(0)
          expect(await runText(request, response)).toMatch(SSRF_BLOCK_RE)
        })

        await test.step('API-SECURITY-OUTBOUND-SSRF-017: a webhook action to a name resolving to loopback delivers nothing', async () => {
          const blocked = await request.post('/api/automations/reg-resolved-webhook/webhook', {
            data: { url: viaResolvedLoopbackHost(mockServer.getApiUrl(paths.webhook)) },
          })
          expect([200, 500]).toContain(blocked.status())
          expect(await hitsOn(mockServer, paths.webhook)).toBe(0)
          expect(await runText(request, blocked)).toMatch(SSRF_BLOCK_RE)
        })

        await test.step('API-SECURITY-OUTBOUND-SSRF-018: a table webhook to a name resolving to loopback is a refused delivery', async () => {
          const created = await request.post('/api/tables/orders/records', {
            data: { fields: { total: 1240 } },
          })
          expect(created.status()).toBe(201)
          await expect
            .poll(async () => {
              const list = await request.get('/api/tables/orders/webhooks/fulfilment/deliveries')
              return ((await list.json()) as { deliveries: unknown[] }).deliveries.length
            })
            .toBeGreaterThan(0)
          expect(await hitsOn(mockServer, paths.fulfilment)).toBe(0)
          const list = await request.get('/api/tables/orders/webhooks/fulfilment/deliveries')
          const [delivery] = (
            (await list.json()) as { deliveries: Array<{ status: string; error: string | null }> }
          ).deliveries
          expect(delivery?.status).toBe('failed')
          expect(String(delivery?.error)).toMatch(SSRF_BLOCK_RE)
        })

        await test.step('API-SECURITY-OUTBOUND-SSRF-019: a connection to a name resolving to loopback sends its credential nowhere', async () => {
          const invoicesRun = await request.post('/api/automations/reg-resolved-invoices/trigger')
          const payablesRun = await request.post('/api/automations/reg-resolved-payables/trigger')
          expect(invoicesRun.status()).toBe(200)
          expect(payablesRun.status()).toBe(200)
          expect(await hitsOn(mockServer, paths.invoices)).toBe(0)
          expect(await hitsOn(mockServer, paths.token)).toBe(0)
          expect(await hitsOn(mockServer, paths.payables)).toBe(0)
          const invoicesStep = (await runDetail(request, invoicesRun)).steps.find(
            (step) => step.name === 'fetchInvoices'
          )
          expect(invoicesStep?.status).toBe('failed')
          expect(String(invoicesStep?.error)).toMatch(SSRF_BLOCK_RE)
          const payablesStep = (await runDetail(request, payablesRun)).steps.find(
            (step) => step.name === 'fetchPayables'
          )
          expect(payablesStep?.status).toBe('failed')
          expect(String(payablesStep?.error)).toMatch(SSRF_BLOCK_RE)
        })

        await test.step('API-SECURITY-OUTBOUND-SSRF-037: a 6to4 address carrying loopback is refused as a literal and as a resolved name', async () => {
          await mockServer.seedResponse(paths.sixToFourLiteral, { apiKey: 'internal-only' })
          await mockServer.seedResponse(paths.sixToFourResolved, { apiKey: 'internal-only' })
          await mockServer.seedResponse(paths.sixToFourPermitted, { invoices: 3 })
          const literal = await request.post('/api/automations/reg-resolved-http/webhook', {
            data: {
              url: viaHost(
                mockServer.getApiUrl(paths.sixToFourLiteral),
                `[${SIX_TO_FOUR_LOOPBACK}]`
              ),
            },
          })
          const resolved = await request.post('/api/automations/reg-resolved-http/webhook', {
            data: {
              url: viaHost(
                mockServer.getApiUrl(paths.sixToFourResolved),
                RESOLVED_SIX_TO_FOUR_HOST
              ),
            },
          })
          expect([200, 500]).toContain(literal.status())
          expect(await hitsOn(mockServer, paths.sixToFourLiteral)).toBe(0)
          expect(await runText(request, literal)).toMatch(SSRF_BLOCK_RE)
          expect([200, 500]).toContain(resolved.status())
          expect(await hitsOn(mockServer, paths.sixToFourResolved)).toBe(0)
          expect(await runText(request, resolved)).toMatch(SSRF_BLOCK_RE)
          const permitted = await request.post('/api/automations/reg-resolved-http/webhook', {
            data: { url: viaPublicLookingHost(mockServer.getApiUrl(paths.sixToFourPermitted)) },
          })
          expect(permitted.status()).toBe(200)
          expect(await hitsOn(mockServer, paths.sixToFourPermitted)).toBe(1)
        })

        await test.step('API-SECURITY-OUTBOUND-SSRF-015: under the opt-out the same name reaches the sink', async () => {
          await startServerWithSchema(resolvedApp, {
            ...resolvingToLoopback(mockServer, { relaxed: true }),
            freshDatabase: true,
          })
          await createAuthenticatedAdmin()
          const relaxed = await request.post('/api/automations/reg-resolved-http/webhook', {
            data: { url: viaResolvedLoopbackHost(mockServer.getApiUrl(paths.http)) },
          })
          expect(relaxed.status()).toBe(200)
          expect(await hitsOn(mockServer, paths.http)).toBe(1)
        })

        await test.step('API-SECURITY-OUTBOUND-SSRF-020: the test resolver hint is ignored on a public deployment', async () => {
          await mockServer.seedResponse(paths.publicSink, { ok: true })
          await startServerWithSchema(
            {
              name: 'ssrf-resolved-public-app',
              automations: [httpGetAutomation('reg-resolved-public', 1000)],
            },
            {
              env: {
                ...resolvingToLoopback(mockServer).env,
                BASE_URL: 'https://crm.atelier-marceau.example',
              },
              freshDatabase: true,
            }
          )
          const response = await request.post('/api/automations/reg-resolved-public/webhook', {
            data: { url: viaResolvedLoopbackHost(mockServer.getApiUrl(paths.publicSink)) },
          })
          expect([200, 500]).toContain(response.status())
          expect(await hitsOn(mockServer, paths.publicSink)).toBe(1)
        })
      }

      // story: a per-host allowlist lifts the private-address refusal for the
      // listed hosts only — one boot serves -022 to -024, then -025 and -026
      {
        const stamp = Date.now()
        const paths = {
          ledger: `reg-allow-ledger-${stamp}`,
          payroll: `reg-allow-payroll-${stamp}`,
          redirect: `reg-allow-redirect-${stamp}`,
          mirror: `reg-allow-mirror-${stamp}`,
          port: `reg-allow-port-${stamp}`,
        }
        const allowApp = {
          name: 'ledger-sync',
          auth: { strategies: [{ type: 'emailAndPassword' as const }] },
          automations: [httpGetAutomation('ledger-sync-fetch', 1000)],
        }
        const fetchVia = (path: string, host: string) =>
          request.post('/api/automations/ledger-sync-fetch/webhook', {
            data: { url: viaHost(mockServer.getApiUrl(path), host) },
          })

        await test.step('API-SECURITY-OUTBOUND-SSRF-022: a listed host reaches the private address it resolves to, in any case', async () => {
          await mockServer.seedResponse(paths.ledger, { balance: 1250, currency: 'EUR' })
          await mockServer.seedResponse(paths.payroll, { salaries: 'confidential' })
          await mockServer.seedResponse(paths.mirror, { AccessKeyId: 'ASIA-not-for-you' })
          await seedRedirect(
            mockServer,
            paths.redirect,
            viaHost(mockServer.getApiUrl(paths.payroll), PRIVATE_PAYROLL_HOST)
          )
          await startServerWithSchema(allowApp, {
            ...allowListed(mockServer, `LEDGER-SIDECAR.test,${METADATA_MIRROR_HOST}`),
            freshDatabase: true,
          })
          await createAuthenticatedAdmin()
          const reached = await fetchVia(paths.ledger, PRIVATE_LEDGER_HOST)
          expect(reached.status()).toBe(200)
          expect(await hitsOn(mockServer, paths.ledger)).toBe(1)
        })

        await test.step('API-SECURITY-OUTBOUND-SSRF-023: an unlisted private host is refused, directly and as a listed host redirect', async () => {
          await fetchVia(paths.payroll, PRIVATE_PAYROLL_HOST)
          expect(await hitsOn(mockServer, paths.payroll)).toBe(0)
          await fetchVia(paths.redirect, PRIVATE_LEDGER_HOST)
          expect(await hitsOn(mockServer, paths.redirect)).toBe(1)
          expect(await hitsOn(mockServer, paths.payroll)).toBe(0)
        })

        await test.step('API-SECURITY-OUTBOUND-SSRF-024: a metadata address stays refused through a listed name, and as an address', async () => {
          const byName = await fetchVia(paths.mirror, METADATA_MIRROR_HOST)
          expect(await hitsOn(mockServer, paths.mirror)).toBe(0)
          expect(await runText(request, byName)).toMatch(SSRF_BLOCK_RE)
          const byAddress = await request.post('/api/automations/ledger-sync-fetch/webhook', {
            data: { url: METADATA_URL },
          })
          expect(await runText(request, byAddress)).toMatch(/link.?local/i)
        })

        await test.step('API-SECURITY-OUTBOUND-SSRF-025: a host listed with a port reaches that port only', async () => {
          await mockServer.seedResponse(paths.port, { balance: 1250 })
          await startServerWithSchema(allowApp, {
            ...allowListed(mockServer, `${PRIVATE_LEDGER_HOST}:1`),
            freshDatabase: true,
          })
          await fetchVia(paths.port, PRIVATE_LEDGER_HOST)
          expect(await hitsOn(mockServer, paths.port)).toBe(0)
          await startServerWithSchema(allowApp, {
            ...allowListed(mockServer, `${PRIVATE_LEDGER_HOST}:${mockPort(mockServer)}`),
            freshDatabase: true,
          })
          const listedPort = await fetchVia(paths.port, PRIVATE_LEDGER_HOST)
          expect(listedPort.status()).toBe(200)
          expect(await hitsOn(mockServer, paths.port)).toBe(1)
        })

        await test.step('API-SECURITY-OUTBOUND-SSRF-026: a wildcard, a range or an impossible port refuses to start, naming the entry', async () => {
          for (const entry of ['*.corp.example', '10.0.0.0/8', `${PRIVATE_LEDGER_HOST}:0`]) {
            const refusal = await bootRefusal(
              startServerWithSchema(allowApp, {
                env: {
                  ...ENFORCED.env,
                  SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: `${PRIVATE_LEDGER_HOST},${entry}`,
                },
              })
            )
            const line = (refusal ?? '')
              .split('\n')
              .find(
                (candidate) =>
                  candidate.includes('SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS') &&
                  candidate.includes(entry)
              )
            expect(line, `no error line names "${entry}"`).toBeDefined()
          }
        })

        await test.step('API-SECURITY-OUTBOUND-SSRF-027: a link-local or cloud metadata address, in any spelling, refuses to start as never reachable', async () => {
          for (const entry of ['169.254.169.254:80', '100.100.100.200', '[fe80::1]']) {
            const refusal = await bootRefusal(
              startServerWithSchema(allowApp, {
                env: {
                  ...ENFORCED.env,
                  SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: `${PRIVATE_LEDGER_HOST},${entry}`,
                },
              })
            )
            const line = (refusal ?? '')
              .split('\n')
              .find(
                (candidate) =>
                  candidate.includes('SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS') &&
                  candidate.includes(entry)
              )
            expect(line, `no error line names "${entry}"`).toBeDefined()
            expect(line).toMatch(/never reachable/i)
          }
        })
      }

      // story: the egress an operator declares — an allow-list of hosts and a
      // proxy every app-steered request leaves through, both adding to the guard
      {
        const stamp = Date.now()
        const egressApp = {
          name: 'atelier-shop',
          auth: { strategies: [{ type: 'emailAndPassword' as const }] },
          automations: [httpGetAutomation('shop-fetch', 1000), webhookAutomation('shop-notify')],
        }
        const fetchVia = async (host: string, path: string): Promise<number> => {
          await mockServer.seedResponse(path, { host })
          const response = await request.post('/api/automations/shop-fetch/webhook', {
            data: { url: viaHost(mockServer.getApiUrl(path), host) },
          })
          expect([200, 500]).toContain(response.status())
          return hitsOn(mockServer, path)
        }

        // -028's boot also declares an MCP server the list does not name (-035).
        const registry = await startFakeMcpServer({ tools: [COMPANY_LOOKUP_TOOL] })

        await test.step('API-SECURITY-OUTBOUND-SSRF-028: an unlisted host is sent nothing and the run says why, a listed one is reached', async () => {
          await startServerWithSchema(egressApp, {
            env: {
              ...enforcedBehindPartnerHop(mockServer).env,
              SOVRIUM_EGRESS_ALLOW_HOSTS: PUBLIC_LOOKING_HOST,
              MCP_CLIENT_SERVERS: `registry=${registry.url}`,
            },
          })
          await createAuthenticatedAdmin()
          const vendorPath = `egress-reg-vendor-${stamp}`
          await mockServer.seedResponse(vendorPath, { leads: ['exfiltrated'] })
          const toVendor = await request.post('/api/automations/shop-fetch/webhook', {
            data: { url: viaHost(mockServer.getApiUrl(vendorPath), 'other-vendor.example') },
          })
          expect(await hitsOn(mockServer, vendorPath)).toBe(0)
          expect(await runText(request, toVendor)).toMatch(/not allowed/i)
          const hookPath = `egress-reg-vendor-hook-${stamp}`
          await mockServer.seedResponse(hookPath, { ok: true })
          await request.post('/api/automations/shop-notify/webhook', {
            data: { url: viaHost(mockServer.getApiUrl(hookPath), 'other-vendor.example') },
          })
          expect(await hitsOn(mockServer, hookPath)).toBe(0)
          expect(await fetchVia(PUBLIC_LOOKING_HOST, `egress-reg-partner-${stamp}`)).toBe(1)
        })

        await test.step('API-SECURITY-OUTBOUND-SSRF-035: an MCP server on a host the list does not name is refused and hears nothing', async () => {
          const status = await mcpServerStatus(request, 'registry', 'refused')
          expect(String(status['reason'])).toMatch(/not allowed/i)
          expect(registry.requests()).toEqual([])
        })

        await test.step('API-SECURITY-OUTBOUND-SSRF-030: a listed host redirecting to an unlisted one is not followed', async () => {
          const vendorPath = `egress-reg-redirect-vendor-${stamp}`
          const partnerRedirect = `egress-reg-redirect-partner-${stamp}`
          await mockServer.seedResponse(vendorPath, { leads: ['exfiltrated'] })
          await seedRedirect(
            mockServer,
            partnerRedirect,
            viaHost(mockServer.getApiUrl(vendorPath), 'other-vendor.example')
          )
          await request.post('/api/automations/shop-fetch/webhook', {
            data: { url: viaPublicLookingHost(mockServer.getApiUrl(partnerRedirect)) },
          })
          expect(await hitsOn(mockServer, partnerRedirect)).toBe(1)
          expect(await hitsOn(mockServer, vendorPath)).toBe(0)
        })

        await test.step('API-SECURITY-OUTBOUND-SSRF-029: *. allows every subdomain in any case, never the domain nor a look-alike', async () => {
          await startServerWithSchema(egressApp, {
            env: {
              ...enforcedBehindPartnerHop(mockServer).env,
              SOVRIUM_EGRESS_ALLOW_HOSTS: '*.partner.example',
            },
          })
          expect(await fetchVia('EU.API.Partner.Example', `egress-reg-sub-${stamp}`)).toBe(1)
          expect(await fetchVia('partner.example', `egress-reg-apex-${stamp}`)).toBe(0)
          expect(await fetchVia('evilpartner.example', `egress-reg-lookalike-${stamp}`)).toBe(0)
        })

        await test.step('API-SECURITY-OUTBOUND-SSRF-031: an entry wider than one host or domain refuses to start, naming it', async () => {
          for (const entry of ['*', '*.com', '10.0.0.0/8', 'api.partner.example:443']) {
            const refusal = await bootRefusal(
              startServerWithSchema(egressApp, {
                env: {
                  ...ENFORCED.env,
                  SOVRIUM_EGRESS_ALLOW_HOSTS: `${PUBLIC_LOOKING_HOST},${entry}`,
                },
              })
            )
            const line = (refusal ?? '')
              .split('\n')
              .find(
                (candidate) =>
                  candidate.includes('SOVRIUM_EGRESS_ALLOW_HOSTS') &&
                  candidate.includes(`"${entry}"`)
              )
            expect(line, `no error line names "${entry}"`).toBeDefined()
          }
        })

        await test.step('API-SECURITY-OUTBOUND-SSRF-034: a proxy that is not an http or https address of a host refuses to start, hiding its password', async () => {
          for (const value of [
            'socks5://proxy.internal:1080',
            'ftp://egress:s3cr3t-pass@p.internal:21',
          ]) {
            const refusal = await bootRefusal(
              startServerWithSchema(egressApp, {
                env: { ...ENFORCED.env, SOVRIUM_EGRESS_PROXY: value },
              })
            )
            expect(refusal).toContain('SOVRIUM_EGRESS_PROXY')
            expect(refusal).not.toContain('s3cr3t-pass')
          }
        })

        await test.step('API-SECURITY-OUTBOUND-SSRF-032: with SOVRIUM_EGRESS_PROXY set, a request leaves through that proxy', async () => {
          await startServerWithSchema(egressApp, {
            env: {
              ...ENFORCED.env,
              SOVRIUM_EGRESS_PROXY: new URL(mockServer.getApiUrl('')).origin,
              HTTP_PROXY: '',
              http_proxy: '',
            },
          })
          expect(await fetchVia(PUBLIC_LOOKING_HOST, `egress-reg-proxy-${stamp}`)).toBe(1)
        })

        await test.step('API-SECURITY-OUTBOUND-SSRF-033: an unreachable declared proxy fails the step, sends nothing around it, and hides its password', async () => {
          await startServerWithSchema(egressApp, {
            env: {
              ...enforcedBehindPartnerHop(mockServer).env,
              SOVRIUM_EGRESS_PROXY: 'http://egress:s3cr3t-pass@127.0.0.1:9',
            },
          })
          await createAuthenticatedAdmin()
          const before = serverOutput().length
          const sinkPath = `egress-reg-proxy-down-${stamp}`
          await mockServer.seedResponse(sinkPath, { status: 'paid' })
          const response = await request.post('/api/automations/shop-fetch/webhook', {
            data: { url: viaPublicLookingHost(mockServer.getApiUrl(sinkPath)) },
          })
          const run = await runDetail(request, response)
          expect(run.steps.find((step) => step.name === 'fetchUrl')?.status).toBe('failed')
          expect(await hitsOn(mockServer, sinkPath)).toBe(0)
          expect(serverOutput().slice(before)).not.toContain('s3cr3t-pass')
        })

        await test.step('API-SECURITY-OUTBOUND-SSRF-036: the MCP client goes through the declared proxy, never around it', async () => {
          const proxy = await startRecordingProxy()
          try {
            // The private-address guard relaxed, as the harness runs it, so
            // only the proxy stands between the client and the loopback server.
            await startServerWithSchema(egressApp, {
              env: {
                SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1',
                MCP_CLIENT_SERVERS: `registry=${registry.url}`,
                SOVRIUM_EGRESS_PROXY: proxy.url,
                HTTP_PROXY: '',
                http_proxy: '',
              },
            })
            await createAuthenticatedAdmin()
            const status = await mcpServerStatus(request, 'registry', /^(unavailable|error)$/)
            const registryHost = new URL(registry.url).host
            expect(proxy.requestLines().some((line) => line.includes(registryHost))).toBe(true)
            expect(registry.requests()).toEqual([])
            expect(status['status']).not.toBe('connected')
          } finally {
            await proxy.close()
            await registry.close()
          }
        })
      }

      // story: a client id metadata address any visitor names is fetched under
      // the strictest posture, never under the blanket private-outbound opt-out
      {
        const listener = await startConnectionCounter()
        const host = 'ledger-sidecar.test'
        const clientId = `https://${host}:${listener.port}/oauth/client-metadata`
        const cimdApp = {
          name: 'ssrf-cimd-app',
          auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        }
        const authorize = () =>
          request.get(
            `/api/auth/oauth2/authorize?${new URLSearchParams({
              response_type: 'code',
              client_id: clientId,
              redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
              scope: 'openid',
              code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
              code_challenge_method: 'S256',
            }).toString()}`,
            { maxRedirects: 0 }
          )
        try {
          await test.step('API-SECURITY-OUTBOUND-SSRF-038: a client id metadata address on a private network is never dialled under the opt-out, only when its host and port are listed', async () => {
            await startServerWithSchema(cimdApp, {
              freshDatabase: true,
              env: {
                MCP_ENABLED: 'true',
                SOVRIUM_TEST_RESOLVE_HOST: `${host}=127.0.0.1`,
                SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1',
              },
            })
            await createAuthenticatedAdmin()
            const refused = await authorize()
            expect(refused.status()).toBe(400)
            expect(await refused.json()).toMatchObject({ error: 'invalid_client' })
            expect(listener.connections(), 'connections to the private address').toBe(0)

            await startServerWithSchema(cimdApp, {
              freshDatabase: true,
              env: {
                MCP_ENABLED: 'true',
                SOVRIUM_TEST_RESOLVE_HOST: `${host}=127.0.0.1`,
                SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '',
                SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: `${host}:${listener.port}`,
              },
            })
            await createAuthenticatedAdmin()
            await authorize()
            expect(listener.connections(), 'connections to the listed host').toBeGreaterThanOrEqual(
              1
            )
          })

          await test.step('API-SECURITY-OUTBOUND-SSRF-039: with SOVRIUM_EGRESS_ALLOW_HOSTS set, a client id metadata address on a host the list does not name is never dialled, while a listed one is', async () => {
            const envAllowing = (allowHosts: string) => ({
              MCP_ENABLED: 'true',
              SOVRIUM_TEST_RESOLVE_HOST: `${host}=127.0.0.1`,
              SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: `${host}:${listener.port}`,
              SOVRIUM_EGRESS_ALLOW_HOSTS: allowHosts,
            })
            await startServerWithSchema(cimdApp, {
              freshDatabase: true,
              env: envAllowing('claude.ai'),
            })
            await createAuthenticatedAdmin()
            const before = listener.connections()
            const refused = await authorize()
            expect(refused.status()).toBe(400)
            expect(await refused.json()).toMatchObject({ error: 'invalid_client' })
            expect(listener.connections(), 'connections to the unlisted host').toBe(before)

            await startServerWithSchema(cimdApp, {
              freshDatabase: true,
              env: envAllowing(`claude.ai,${host}`),
            })
            await createAuthenticatedAdmin()
            await authorize()
            expect(listener.connections(), 'connections to the listed host').toBeGreaterThan(before)
          })
        } finally {
          await listener.close()
        }
      }
    }
  )

  test(
    'API-SECURITY-OUTBOUND-SSRF-006: SOVRIUM_ALLOW_PRIVATE_OUTBOUND set to anything but 1 or true refuses to start, and true opens loopback delivery exactly as 1 does',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mockServer }) => {
      const app = {
        name: 'ssrf-flag-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] as const },
        automations: [webhookAutomation('ssrf-flag-sink')],
      }

      for (const value of ['0', 'false', 'yes']) {
        // GIVEN: An operator who wrote a value meaning "off" (or a guess at "on")
        // WHEN: The server starts
        const refusal = await bootRefusal(
          startServerWithSchema(app, { env: { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: value } })
        )
        // THEN: It refuses, naming the variable, the value and the accepted
        // values: `0` is not one of them
        expectFlagRefusal(refusal, 'SOVRIUM_ALLOW_PRIVATE_OUTBOUND', value)
      }

      // CONTROL: `true` is an accepted spelling and relaxes the guard on every
      // outbound path, so a webhook aimed at the loopback sink is delivered.
      // Without this, a server refusing every value would pass the loop above.
      const allowedPath = `ssrf-flag-true-${Date.now()}`
      await mockServer.seedResponse(allowedPath, { ok: true })
      await startServerWithSchema(app, { env: { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: 'true' } })
      await createAuthenticatedAdmin()
      const delivered = await request.post('/api/automations/ssrf-flag-sink/webhook', {
        data: { url: mockServer.getApiUrl(allowedPath) },
      })
      expect(delivered.status()).toBe(200)
      const recorded = await mockServer.waitForApiRequest((r) => r.path.includes(allowedPath))
      expect(recorded.path).toContain(allowedPath)
    }
  )

  test(
    'API-SECURITY-OUTBOUND-SSRF-014: sovrium init --from-bundle aimed at a loopback source is refused before any connection is opened and writes nothing, and the same source is reached under the opt-out',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a listener on loopback standing for an internal service, and a
      // starter link that names it, as a hostile email could
      const listener = await startConnectionCounter()
      const workspace = await mkdtemp(join(tmpdir(), 'sovrium-ssrf-bundle-'))
      const target = join(workspace, 'atelier-crm')
      const enforced = { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '', SOVRIUM_ALLOW_INSECURE: '' }
      try {
        for (const url of [
          `https://127.0.0.1:${listener.port}/starter.tar.gz`,
          `https://localhost:${listener.port}/starter.tar.gz`,
        ]) {
          // WHEN: the person opens it, with the SSRF guard enforced
          const refused = await captureCliCommand('init', ['--from-bundle', url, target], {
            env: enforced,
            timeout: 60_000,
          })
          // THEN: it is refused by the guard, before any socket is opened
          expect(refused.exitCode, url).not.toBe(0)
          expect(`${refused.stdout}\n${refused.stderr}`, url).toMatch(/blocked|SSRF|loopback/i)
          expect(listener.connections(), url).toBe(0)
          // AND: nothing is written
          expect(await readdir(workspace), url).toEqual([])
        }

        // CONTROL: under the opt-out the same link does dial the listener, so the
        // zero above is the guard's doing, not an unreachable port. The import
        // still fails (the listener speaks no TLS), and still writes nothing.
        const reached = await captureCliCommand(
          'init',
          ['--from-bundle', `https://127.0.0.1:${listener.port}/starter.tar.gz`, target],
          { env: { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1' }, timeout: 60_000 }
        )
        expect(reached.exitCode).not.toBe(0)
        expect(listener.connections()).toBeGreaterThanOrEqual(1)
        expect(await readdir(workspace)).toEqual([])
      } finally {
        await listener.close()
        await rm(workspace, { recursive: true, force: true })
      }
    }
  )
})
