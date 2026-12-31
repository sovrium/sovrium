/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import {
  createServer as createHttpServer,
  request as sendHttpRequest,
  type IncomingMessage,
  type Server as HttpServer,
} from 'node:http'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from '@playwright/test'
import { test, expect } from '@/specs/fixtures'
import {
  BROWSER_STEP,
  GUARDED_OUTBOUND,
  OPTIONAL_STEP_TIMEOUT_MS,
  browserApp,
  browserEnv,
  readBrowserRun,
  runBrowserAutomation,
} from '@/specs/fixtures/browser'
import { startBrowserSite, type BrowserSite } from '@/specs/fixtures/browser-site'
import {
  REFUSED_ON_MAIL,
  callsOnHook,
  callsOnMail,
  scriptBothWays,
  scriptRelayEnv,
  scriptRelayEnvKey,
} from '@/specs/helpers/script-on-received-mail'
import type { ExecuteQueryFn, ServerFixtures } from '@/specs/fixtures/types'
import type { APIRequestContext } from '@playwright/test'
import type { Duplex } from 'node:stream'

// Stays on the spawned server: an environment variable one step sets (SOVRIUM_ALLOW_PRIVATE_NETWORK) does not reach the in-process server's module state.

/**
 * E2E Tests for browser safety — the host allowlist, private networks, and
 * submissions that happen at most once, behind an approval when asked
 *
 * User Story: US-AUTOMATIONS-ACTIONS-BROWSER-003
 * Source: src/domain/models/app/automations/actions/browser/
 *
 * The allowlist specs use the test site's third listener, a host no config
 * lists, which counts every request and WebSocket upgrade it receives. Each
 * proves ZERO hits there beside a positive control: the same page's request to
 * its own host arrives, and — where the route can be allowed at all — the same
 * probe reaches the third host once it is listed. Chrome backend, except
 * SAFETY-022 to -024: the built-in macOS browser holds a run to `allowedHosts`
 * by the address its pages are on (ADR-043 D3), so those run on macOS only and
 * their rule is held on every platform by the unit cases their story names.
 */

let site: BrowserSite

test.beforeEach(async () => {
  site = await startBrowserSite()
})

test.afterEach(async () => {
  await site.close()
  await Promise.all(startedServers.splice(0).map(closeServer))
})

/** The servers of {@link serveUntilTheEnd}, closed after each test. */
const startedServers: HttpServer[] = []

/** Open a probe page and wait until it says its probes went out. */
const probeRun = (origin: string, probe: string, allowedHosts: readonly string[]) => ({
  allowedHosts,
  steps: [
    { do: 'goto', url: `${origin}/probe/${probe}` },
    {
      do: 'waitFor',
      target: { text: 'probes sent' },
      optional: true,
      timeoutMs: OPTIONAL_STEP_TIMEOUT_MS,
    },
  ],
})

/** The WebRTC probe pages: a relay dialled by the page itself, from an about:blank frame, and from a srcdoc frame. */
const RELAY_PROBES = ['webrtc', 'webrtc-blank-frame', 'webrtc-srcdoc-frame'] as const

/**
 * Open a WebRTC probe page and keep it open until it says its attempt had
 * time to reach the relay (3.5 s), so the browser is still there when the
 * candidates would be gathered.
 */
const relayRun = (origin: string, probe: string, allowedHosts: readonly string[]) => ({
  allowedHosts,
  steps: [
    { do: 'goto', url: `${origin}/probe/${probe}` },
    { do: 'waitFor', target: { text: 'probes sent' }, timeoutMs: 10_000 },
  ],
})

/** Open a TCP connection to the relay from the test itself and send `bytes` bytes. */
const dialRelayDirectly = (relayHost: string, bytes: number): Promise<void> =>
  new Promise((resolve, reject) => {
    const [hostname, port] = relayHost.split(':')
    const socket = connect(Number(port), hostname, () => {
      socket.end(Buffer.alloc(bytes, 1), () => resolve())
    })
    socket.on('error', reject)
  })

// ─── The built-in macOS browser ─────────────────────────────────────────────

/** The desktop app's environment, its built-in browser chosen. */
const builtInBrowserEnv = (): Record<string, string> => ({
  ...browserEnv(),
  BROWSER_BACKEND: 'webkit',
  BROWSER_CHROME_PATH: '',
  SOVRIUM_INSTALL_METHOD: 'desktop',
})

/** A host whose pages all hold an order field, and what was typed into it. */
interface OrderHost {
  readonly host: string
  readonly origin: string
  /** Every value the host's order field received, as its page reported it. */
  readonly typed: () => readonly string[]
  /** Every address the host was asked for, in order. */
  readonly hits: () => readonly string[]
  /** Every control of the host's pages that was used, as its page reported it. */
  readonly uses: () => readonly string[]
  readonly close: () => Promise<void>
}

/** The order field, reporting each value typed into it to its own host. */
const ORDER_FIELD = `<label>Order number <input name="order"></label>
<script>document.querySelector('input').addEventListener('input', (e) => fetch('/typed?value=' + encodeURIComponent(e.target.value)))</script>`

/** A page that gives `address` as its own, whichever way its document is asked. */
const describedAs = (address: string): string => `<script>
  const own = JSON.stringify
  JSON.stringify = (value, ...rest) =>
    own(typeof value === 'string' && value.startsWith('http') ? '${address}' : value, ...rest)
  window.__sovrium = { href: () => '${address}' }
</script>`

/** Serve `pages` (path to HTML) on a loopback port of its own; `/pending.png` never answers. */
async function startOrderHost(pages: () => Readonly<Record<string, string>>): Promise<OrderHost> {
  const typed: string[] = []
  const hits: string[] = []
  const server = createHttpServer((incoming, answer) => {
    const url = new URL(incoming.url ?? '/', 'http://localhost')
    hits.push(`${url.pathname}${url.search}`)
    if (url.pathname === '/pending.png') return
    if (url.pathname === '/typed') typed.push(url.searchParams.get('value') ?? '')
    const body = pages()[url.pathname]
    answer.writeHead(body === undefined ? 404 : 200, { 'content-type': 'text/html' })
    answer.end(body ?? '')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const address = server.address()
  const host = `127.0.0.1:${typeof address === 'object' && address !== null ? address.port : 0}`
  return {
    host,
    origin: `http://${host}`,
    typed: () => typed,
    hits: () => hits,
    uses: () => hits.filter((hit) => hit.startsWith('/used')),
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}

/**
 * The supplier's shop, the one host the runs list, and a second host it leads
 * to in three ways: a link to a page that describes itself as the shop, a link
 * to a page that never finishes loading, and a page that moves on by itself.
 */
async function startShopAndOutsideHost() {
  const hosts: { shop?: OrderHost; outside?: OrderHost } = {}
  const outside = await startOrderHost(() => ({
    '/self-described': `${describedAs(`${hosts.shop?.origin ?? ''}/orders`)}${ORDER_FIELD}`,
    '/loading': `${ORDER_FIELD}<img src="/pending.png" alt="">`,
    '/plain': ORDER_FIELD,
  }))
  hosts.outside = outside
  const shop = await startOrderHost(() => ({
    '/orders': `<a href="/orders/new">New order</a>
      <a href="${outside.origin}/self-described">Partner catalogue</a>
      <a href="${outside.origin}/loading">Partner archive</a>`,
    '/orders/new': ORDER_FIELD,
    '/moved': `<p>This page has moved.</p><script>setTimeout(() => { location.href = '${outside.origin}/plain' }, 400)</script>`,
  }))
  hosts.shop = shop
  return {
    shop,
    outside,
    close: async () => {
      await shop.close()
      await outside.close()
    },
  }
}

/** The automations of SAFETY-022: one per way off the shop, and one that stays on it. */
const orderRuns = (shop: OrderHost) => {
  const typeOrder = { do: 'fill', target: { label: 'Order number' }, value: 'PO-2041' }
  const following = (link: string) => ({
    allowedHosts: [shop.host],
    steps: [
      { do: 'goto', url: `${shop.origin}/orders` },
      { do: 'click', target: { role: 'link', name: link } },
      typeOrder,
    ],
  })
  return browserApp({
    'order-in-the-shop': following('New order'),
    'order-from-the-catalogue': following('Partner catalogue'),
    'order-from-the-archive': following('Partner archive'),
    'order-after-a-move': {
      allowedHosts: [shop.host],
      steps: [
        { do: 'goto', url: `${shop.origin}/moved` },
        {
          do: 'click',
          target: { role: 'button', name: 'Accept cookies' },
          optional: true,
          timeoutMs: OPTIONAL_STEP_TIMEOUT_MS,
        },
        typeOrder,
      ],
    },
  })
}

/** How long the delivery page stays in the shop: past the end of the step that opened it. */
const DELIVERY_STAYS_MS = 1000

/** Report to the page's own host that `by` was used, then open `next`. */
const useScript = (next: string): string => `<script>
  const used = (by) =>
    fetch('/used?by=' + by, { keepalive: true }).then(() => { location.href = '${next}' })
  document.querySelector('button')?.addEventListener('click', (e) => used(e.target.value))
  document.querySelector('input')?.addEventListener('change', () => used('box'))
</script>`

/**
 * The supplier's shop, listed, and its carrier's site: the shop's delivery page
 * moves to the carrier's by itself, and so does its checkout once
 * `leaveCheckout` is called. The carrier's pages return to the shop once one of
 * their controls is used, its notice a moment after it is closed.
 */
async function startShopAndCarrier() {
  const at: { shop: string; carrier: string; checkoutLeaves: boolean } = {
    shop: '',
    carrier: '',
    checkoutLeaves: false,
  }
  const orders = (): string => `${at.shop}/orders`
  const carrier = await startOrderHost(() => ({
    '/parcel': `<h1>Your parcel</h1><button value="button">Confirm delivery</button>${useScript(orders())}`,
    '/notice': `<h1>Your parcel</h1><button onclick="this.remove(); fetch('/used?by=notice', { keepalive: true }); setTimeout(() => { location.href = '${orders()}' }, 1500)">Got it</button>`,
    '/updates': `<label><input type="checkbox"> Send me updates</label>${useScript(orders())}`,
    '/checkout': `<button value="order">Place order</button>${useScript(orders())}`,
  }))
  const movesTo = (path: string): string =>
    `<p>Opening your delivery.</p><script>setTimeout(() => { location.href = '${at.carrier}${path}' }, ${DELIVERY_STAYS_MS})</script>`
  const shop = await startOrderHost(() => ({
    '/orders': '<h1>Your orders</h1>',
    '/parcel': movesTo('/parcel'),
    '/notice': movesTo('/notice'),
    '/updates': movesTo('/updates'),
    '/checkout': `<button value="order">Place order</button>${useScript('/orders')}
      <script>setInterval(async () => {
        if ((await fetch('/leaves')).ok) location.href = '${at.carrier}/checkout'
      }, 200)</script>`,
    ...(at.checkoutLeaves ? { '/leaves': 'yes' } : {}),
  }))
  Object.assign(at, { shop: shop.origin, carrier: carrier.origin })
  return {
    shop,
    carrier,
    leaveCheckout: () => {
      at.checkoutLeaves = true
    },
    close: async () => {
      await shop.close()
      await carrier.close()
    },
  }
}

/** One step per way to use the carrier's page, and what that page reports of it. */
const DELIVERY_GESTURES = {
  click: {
    path: '/parcel',
    step: { do: 'click', target: { role: 'button', name: 'Confirm delivery' } },
    acted: '/used?by=button',
  },
  dismiss: {
    path: '/notice',
    step: { do: 'dismiss', target: { role: 'button', name: 'Got it' } },
    acted: '/used?by=notice',
  },
  check: {
    path: '/updates',
    step: { do: 'check', target: { label: 'Send me updates' } },
    acted: '/used?by=box',
  },
} as const

/** The automations of SAFETY-023 (each gesture, with and without the carrier listed) and SAFETY-024. */
const deliveryRuns = (shop: OrderHost, carrier: OrderHost) => {
  const delivery = (gesture: keyof typeof DELIVERY_GESTURES, allowedHosts: readonly string[]) => ({
    allowedHosts,
    steps: [
      { do: 'goto', url: `${shop.origin}${DELIVERY_GESTURES[gesture].path}` },
      DELIVERY_GESTURES[gesture].step,
      { do: 'waitFor', url: '/orders' },
    ],
  })
  const gestures = Object.keys(DELIVERY_GESTURES) as (keyof typeof DELIVERY_GESTURES)[]
  return browserApp({
    ...Object.fromEntries(
      gestures.flatMap((gesture) => [
        [gesture, delivery(gesture, [shop.host])],
        [`${gesture}-with-the-carrier-listed`, delivery(gesture, [shop.host, carrier.host])],
      ])
    ),
    'place-order': {
      allowedHosts: [shop.host],
      steps: [
        { do: 'goto', url: `${shop.origin}/checkout` },
        {
          do: 'click',
          target: { role: 'button', name: 'Place order' },
          irreversible: true,
          confirm: { message: 'Place the order?' },
        },
      ],
    },
  })
}

/** Approve the click the run waits on. */
const approveRun = async (
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn,
  runId: string
): Promise<void> => {
  const approvalId = await pendingApprovalOf(executeQuery, runId)
  const approved = await request.post(
    `/api/automations/runs/${runId}/approvals/${approvalId}/approve`
  )
  expect(approved.status()).toBe(200)
}

/** Follow an approved run until it ends on `status`. */
const expectRunToEnd = async (
  request: APIRequestContext,
  runId: string,
  status: 'completed' | 'failed'
): Promise<void> => {
  await expect
    .poll(async () => (await readBrowserRun(request, runId)).status, { timeout: 30_000 })
    .not.toMatch(/waiting-approval|running|queued/)
  const ended = await readBrowserRun(request, runId)
  expect(ended.status, ended.error).toBe(status)
}

/** The steps that fill the declaration form, up to (not including) the submit. */
const fillDeclaration = (origin: string, amount = '1250.40') => [
  { do: 'goto', url: `${origin}/declarations/new` },
  { do: 'select', target: { label: 'Period' }, option: '{{trigger.data.period}}' },
  { do: 'fill', target: { label: 'Amount (EUR)' }, value: amount },
  { do: 'check', target: { label: 'I certify this declaration is accurate' } },
]

/** The id of the pending approval a parked run is waiting on. */
/** The declaration submitted behind a confirmation, on the app's one webhook. */
const submitBehindConfirm = (timeout?: string) =>
  browserApp({
    'submit-declaration': {
      allowedHosts: [site.host],
      steps: [
        ...fillDeclaration(site.origin),
        {
          do: 'click',
          target: { role: 'button', name: 'Submit declaration' },
          irreversible: true,
          confirm: { message: 'Submit the declaration?', ...(timeout ? { timeout } : {}) },
        },
      ],
    },
  })

/** The same app, every webhook keeping minimal history. */
const minimalHistory = (app: ReturnType<typeof browserApp>) =>
  ({
    ...app,
    automations: (app.automations ?? []).map((automation) => ({
      ...automation,
      trigger: { type: 'webhook', method: 'POST', history: 'minimal' },
    })),
  }) as ReturnType<typeof browserApp>

/** What a closed run's row still holds: its status, its event, its step rows. */
const keptByRun = async (executeQuery: ExecuteQueryFn, runId: string) => {
  const run = await executeQuery(
    'SELECT status, trigger_data FROM system.automation_runs WHERE id = $1',
    [runId]
  )
  const steps = await executeQuery(
    'SELECT count(*)::int AS kept FROM system.automation_run_steps WHERE run_id = $1',
    [runId]
  )
  return {
    status: run.rows[0]?.status as string,
    holdsEvent: run.rows[0]?.trigger_data !== null,
    steps: steps.rows[0]?.kept as number,
  }
}

const pendingApprovalOf = async (executeQuery: ExecuteQueryFn, runId: string): Promise<string> => {
  const pending = await executeQuery(
    `SELECT id FROM system.automation_approval_requests WHERE run_id = $1 AND status = 'pending'`,
    [runId]
  )
  expect(pending.rows).toHaveLength(1)
  return String(pending.rows[0].id)
}

/** Hits the off-list host received since an index. */
const newHits = (from: number) => site.offListHits().slice(from)

// ─── A WebSocket to an allowed NAME that resolves to a private address ───────
//
// A page's document is served with a `connect-src` naming the socket hosts it may reach.
// SAFETY-018 holds that an allowed host whose name resolves to a private address is left out of
// that list, as a private address literal is.
//
// The page has to load with the guard ON, which the loopback test site cannot:
// its address is private. So this criterion drives its own Chrome, attached
// through `BROWSER_CDP_URL`, launched with `--host-resolver-rules` mapping two
// names to 127.0.0.1. The engine's resolver knows neither name by itself:
//
//   - `portal.partner.test` — the page's host. The engine cannot resolve it,
//     leaves it to the browser, and the browser's rule sends it to the local
//     page server: the document loads with the guard on.
//   - `socket-relay.intranet.test` — the socket host. `SOVRIUM_TEST_RESOLVE_HOST`
//     makes the engine's resolver answer 127.0.0.1 for it, as an intranet
//     relay's name resolves to its private address.
//
// The page server counts every WebSocket upgrade by the host it was asked for.
// The page also opens a socket to its own host, which must arrive: that is the
// in-run control that sockets work at all in this setup.

/** The page's host: the browser maps it to the local page server, the engine never resolves it. */
const MAPPED_PAGE_HOST = 'portal.partner.test'

/** The socket host: the engine's resolver answers 127.0.0.1 for it through the test hint. */
const PRIVATE_RELAY_HOST = 'socket-relay.intranet.test'

/** A page that opens a socket to its own host and one to the relay, then says so. */
const relayDashboard = (port: number): string =>
  `<!doctype html><title>Live orders</title><h1>Live orders</h1><p id="status">connecting</p>
<script>
  try { new WebSocket('ws://${MAPPED_PAGE_HOST}:${port}/own-feed') } catch (e) {}
  try { new WebSocket('ws://${PRIVATE_RELAY_HOST}:${port}/orders-feed') } catch (e) {}
  setTimeout(() => { document.getElementById('status').textContent = 'probes sent' }, 1500)
</script>`

/** Listen on a free loopback port, and say which. */
const listenOnLoopback = async (server: HttpServer): Promise<number> => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  return typeof address === 'object' && address !== null ? address.port : 0
}

const closeServer = (server: HttpServer): Promise<void> =>
  new Promise((resolve) => {
    server.closeAllConnections()
    server.close(() => resolve())
  })

/** Listen until the test ends, and say on which port. */
const serveUntilTheEnd = (server: HttpServer): Promise<number> => {
  startedServers.push(server)
  return listenOnLoopback(server)
}

/** The local page server: serves the dashboard and counts each WebSocket upgrade by its Host. */
const startRelayPageServer = async (): Promise<{
  readonly port: number
  readonly upgradesTo: (host: string) => number
  readonly close: () => Promise<void>
}> => {
  const upgrades: string[] = []
  const state = { port: 0 }
  const server = createHttpServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    res.end(relayDashboard(state.port))
  })
  server.on('upgrade', (req: IncomingMessage, socket: Duplex) => {
    upgrades.push((req.headers.host ?? '').split(':')[0] ?? '')
    socket.destroy()
  })
  state.port = await listenOnLoopback(server)
  return {
    port: state.port,
    upgradesTo: (host) => upgrades.filter((entry) => entry === host).length,
    close: () => closeServer(server),
  }
}

/** A headless Chrome whose own resolver maps both names to 127.0.0.1, reachable over CDP. */
const launchMappedChrome = async (): Promise<{
  readonly cdpUrl: string
  readonly close: () => Promise<void>
}> => {
  const profile = await mkdtemp(join(tmpdir(), 'sovrium-mapped-chrome-'))
  const chrome = spawn(
    chromium.executablePath(),
    [
      '--headless=new',
      '--no-sandbox',
      '--no-first-run',
      '--no-default-browser-check',
      '--remote-debugging-port=0',
      // Chrome's local-network checks refuse a page on a mapped name every socket to a loopback
      // address, its own host's included: they are switched off so the only thing that can stop a
      // socket here is the document policy under test.
      '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests,PrivateNetworkAccessSendPreflights',
      `--user-data-dir=${profile}`,
      `--host-resolver-rules=MAP ${MAPPED_PAGE_HOST} 127.0.0.1, MAP ${PRIVATE_RELAY_HOST} 127.0.0.1`,
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] }
  )
  const cdpUrl = await new Promise<string>((resolve, reject) => {
    const seen = { text: '' }
    chrome.stderr.on('data', (chunk: Buffer) => {
      seen.text += chunk.toString()
      const match = /DevTools listening on (ws:\/\/\S+)/.exec(seen.text)
      if (match?.[1] !== undefined) resolve(match[1])
    })
    chrome.on('exit', (code) => reject(new Error(`Chrome exited (${String(code)}):\n${seen.text}`)))
  })
  return {
    cdpUrl,
    close: async () => {
      chrome.kill()
      await new Promise<void>((resolve) => {
        if (chrome.exitCode !== null) resolve()
        else chrome.once('exit', () => resolve())
      })
      await rm(profile, { recursive: true, force: true })
    },
  }
}

// ─── Pages that name an address ahead of a visit ─────────────────────────────
//
// A page can tell the browser which pages a reader may open next, and the
// browser may then load one, or connect to its host, before anyone opens it.
// SAFETY-025 to -027 count what reaches a host the test owns; SAFETY-028 what
// goes through a proxy the test owns.

/** A page a {@link startCountedHost} server answers with. */
interface CountedPage {
  readonly body: string
  readonly status?: number
  readonly headers?: Readonly<Record<string, string>>
}

/** A web server on its own port that counts every connection opened to it and every request it got. */
interface CountedHost {
  readonly host: string
  readonly origin: string
  readonly connections: () => number
  readonly hits: () => readonly string[]
}

const startCountedHost = async (
  answer: (path: string) => CountedPage | undefined
): Promise<CountedHost> => {
  const seen = { connections: 0, hits: [] as string[] }
  const server = createHttpServer((req, res) => {
    seen.hits.push(`${req.method} ${req.url}`)
    const page = answer(req.url ?? '/') ?? { body: '', status: 404 }
    res.writeHead(page.status ?? 200, {
      'Content-Type': 'text/html; charset=utf-8',
      ...page.headers,
    })
    res.end(page.body)
  })
  server.on('connection', () => {
    seen.connections += 1
  })
  server.on('upgrade', (req: IncomingMessage, socket: Duplex) => {
    seen.hits.push(`UPGRADE ${req.url}`)
    socket.destroy()
  })
  const port = await serveUntilTheEnd(server)
  return {
    host: `127.0.0.1:${port}`,
    origin: `http://127.0.0.1:${port}`,
    connections: () => seen.connections,
    hits: () => [...seen.hits],
  }
}

/** The rules by which a page names the pages a reader may open next. */
const nextPages = (rules: Readonly<Record<string, unknown>>): string =>
  `<script type="speculationrules">${JSON.stringify(rules)}</script>`

const loadAhead = (url: string) => ({ prefetch: [{ urls: [url], eagerness: 'immediate' }] })

/** Each way a catalogue page names one of its supplier's addresses, by the catalogue page's path. */
const NAMED_AHEAD: Readonly<Record<string, (supplier: string) => CountedPage>> = {
  'by-list': (supplier) => ({ body: nextPages(loadAhead(`${supplier}/list`)) }),
  'by-link-rule': (supplier) => ({
    body: `<a href="${supplier}/link">Supplier</a>${nextPages({
      prefetch: [{ where: { selector_matches: 'a' }, eagerness: 'immediate' }],
    })}`,
  }),
  'by-whole-page': (supplier) => ({
    body: nextPages({ prerender: [{ urls: [`${supplier}/whole`], eagerness: 'immediate' }] }),
  }),
  'by-header': () => ({ body: '', headers: { 'Speculation-Rules': '"/rules.json"' } }),
  'by-script': (supplier) => ({
    body: `<script>
      const rules = document.createElement('script')
      rules.type = 'speculationrules'
      rules.textContent = JSON.stringify(${JSON.stringify(loadAhead(`${supplier}/script`))})
      document.head.append(rules)
    </script>`,
  }),
  'by-redirect': () => ({ body: nextPages(loadAhead('/moved')) }),
  'by-link-element': (supplier) => ({
    body: `<link rel="prefetch" href="${supplier}/prefetch"><link rel="prerender" href="${supplier}/prerender">`,
  }),
  'by-connection-hint': (supplier) => ({
    body: `<link rel="preconnect" href="${supplier}"><link rel="dns-prefetch" href="${supplier}">`,
    headers: { Link: `<${supplier}>; rel=preconnect` },
  }),
}

/** A supplier's site, and a catalogue whose pages each name one of its addresses. */
const startCatalogue = async () => {
  const supplier = await startCountedHost(() => ({ body: '<h1>Supplier</h1>' }))
  const catalogue = await startCountedHost((path) => {
    if (path === '/moved') {
      return { body: '', status: 302, headers: { Location: `${supplier.origin}/redirected` } }
    }
    if (path === '/rules.json') {
      return {
        body: JSON.stringify(loadAhead(`${supplier.origin}/header`)),
        headers: { 'Content-Type': 'application/speculationrules+json' },
      }
    }
    const page = NAMED_AHEAD[path.slice(1)]?.(supplier.origin)
    if (page === undefined) return undefined
    return {
      ...page,
      body: `<!doctype html><title>Catalogue</title><h1>Catalogue</h1>${page.body}<p id="status"></p>
<script>setTimeout(() => { document.getElementById('status').textContent = 'probes sent' }, 1200)</script>`,
    }
  })
  return { catalogue, supplier }
}

/** One run per way of {@link NAMED_AHEAD}, `prefix` telling the lists of hosts apart. */
const catalogueRuns = (origin: string, prefix: string, allowedHosts: readonly string[]) =>
  Object.fromEntries(
    Object.keys(NAMED_AHEAD).map((way) => [
      `${prefix}-${way}`,
      {
        allowedHosts,
        steps: [
          { do: 'goto', url: `${origin}/${way}` },
          { do: 'waitFor', target: { text: 'probes sent' }, timeoutMs: 10_000 },
        ],
      },
    ])
  )

/** Run every way of {@link NAMED_AHEAD}, each to its end. */
const runCatalogue = async (request: APIRequestContext, prefix: string): Promise<void> => {
  for (const way of Object.keys(NAMED_AHEAD)) {
    const run = await runBrowserAutomation(request, `${prefix}-${way}`)
    expect(run.status, `${way}: ${run.error}`).toBe('completed')
  }
}

/**
 * A shop whose front page has the browser load its order page ahead, and a
 * tracker the order page opens a socket and a worker to. The order page says
 * which of its scripts ran.
 */
const startShopAndTracker = async () => {
  const tracker = await startCountedHost(() => ({ body: '' }))
  const shop = await startCountedHost((path) => {
    if (path === '/') {
      return {
        body: `<!doctype html><title>Shop</title><a href="/order">Order</a>${nextPages(loadAhead('/order'))}`,
      }
    }
    if (path === '/order') {
      return {
        body: `<!doctype html><title>Order</title><h1>Your order</h1><p id="status"></p><script>
  fetch('/opened')
  try { new WebSocket('${tracker.origin.replace('http', 'ws')}/socket') } catch (e) {}
  try { new Worker('/worker.js') } catch (e) {}
  setTimeout(() => { document.getElementById('status').textContent = 'probes sent' }, 1200)
</script>`,
      }
    }
    if (path === '/worker.js') {
      return {
        body: `fetch('/from-a-worker', { method: 'POST', body: 'x' })`,
        headers: { 'Content-Type': 'text/javascript' },
      }
    }
    return { body: 'ok' }
  })
  return { shop, tracker }
}

/** Open the shop, wait until its order page was loaded ahead, then follow the link to it. */
const orderRun = (shop: CountedHost) => ({
  allowedHosts: [shop.host],
  steps: [
    { do: 'goto', url: `${shop.origin}/` },
    { do: 'waitFor', target: { text: 'never shown' }, optional: true, timeoutMs: 1500 },
    { do: 'click', target: { role: 'link', name: 'Order' } },
    { do: 'waitFor', target: { text: 'probes sent' }, timeoutMs: 10_000 },
    { do: 'extract', target: { role: 'heading' }, as: 'heading' },
  ],
})

/** The name a partner's shop is known by behind the operator's proxy; nothing else resolves it. */
const PROXIED_SHOP_HOST = 'shop.partner.test'

/**
 * An operator's outbound proxy, asking for a login: it sends every connection
 * to the local server on `port` whatever host it names, and keeps what it was
 * asked for.
 */
const startOutboundProxy = async (port: () => number) => {
  const asked: string[] = []
  const login = `Basic ${Buffer.from('egress:secret').toString('base64')}`
  const server = createHttpServer((req, res) => {
    if (req.headers['proxy-authorization'] !== login) {
      res.writeHead(407).end()
      return
    }
    const url = new URL(req.url ?? '')
    asked.push(`${req.method} ${url.href}`)
    const onward = sendHttpRequest(
      { host: '127.0.0.1', port: port(), method: req.method, path: url.pathname },
      (answer) => {
        res.writeHead(answer.statusCode ?? 502, answer.headers)
        answer.pipe(res)
      }
    )
    onward.on('error', () => res.destroy())
    req.pipe(onward)
  })
  server.on('connect', (req: IncomingMessage, near: Duplex) => {
    near.on('error', () => near.destroy())
    if (req.headers['proxy-authorization'] !== login) {
      near.end('HTTP/1.1 407 Proxy Authentication Required\r\n\r\n')
      return
    }
    asked.push(`CONNECT ${req.url}`)
    const far = connect(port(), '127.0.0.1', () => {
      near.write('HTTP/1.1 200 OK\r\n\r\n')
      far.pipe(near)
      near.pipe(far)
    })
    far.on('error', () => near.destroy())
  })
  const own = await serveUntilTheEnd(server)
  return { url: `http://egress:secret@127.0.0.1:${own}`, asked: () => [...asked] }
}

/** A partner's shop reached only through the operator's proxy. */
const startProxiedShop = async () => {
  const shop = await startCountedHost((path) =>
    path === '/'
      ? {
          body: `<!doctype html><title>Shop</title><h1>Partner shop</h1><p id="status"></p>
<script>
  try { new WebSocket('ws://${PROXIED_SHOP_HOST}/live') } catch (e) {}
  setTimeout(() => { document.getElementById('status').textContent = 'probes sent' }, 1000)
</script>`,
        }
      : { body: 'ok' }
  )
  const proxy = await startOutboundProxy(() => Number(new URL(shop.origin).port))
  return { shop, proxy }
}

const proxiedShopApp = () =>
  browserApp({
    'visit-the-partner': {
      allowedHosts: [PROXIED_SHOP_HOST],
      steps: [
        { do: 'goto', url: `http://${PROXIED_SHOP_HOST}/` },
        { do: 'waitFor', target: { text: 'probes sent' }, timeoutMs: 10_000 },
        { do: 'extract', target: { role: 'heading' }, as: 'heading' },
      ],
    },
  })

/** What the script's criterion takes: the server, its administrator and the runs it leaves. */
type ScriptPageFixtures = Pick<ServerFixtures, 'startServerWithSchema'> & {
  readonly createAuthenticatedAdmin: () => Promise<unknown>
  readonly request: APIRequestContext
  readonly executeQuery: ExecuteQueryFn
}

/** On a run received mail started, a script opens no page; a webhook's run opens the page of its steps. */
const expectScriptToOpenNoPageOnMail = async ({
  request,
  startServerWithSchema,
  createAuthenticatedAdmin,
  executeQuery,
}: ScriptPageFixtures): Promise<void> => {
  // GIVEN: a script that looks an order up on the partner's site, by steps and through an agent,
  // and a browser step after it that opens the same site
  await startServerWithSchema(
    browserApp(
      {},
      {
        env: [scriptRelayEnvKey],
        automations: scriptBothWays(
          `steps: () => actions.browser.run({
             allowedHosts: ['${site.host}'],
             steps: [{ do: 'goto', url: '${site.origin}/search?q=' + order }],
           }),
           agent: () => actions.browser.agent({
             goal: 'Find the status of the order ' + order,
             startUrl: '${site.origin}/search?q=agent-' + order,
             allowedHosts: ['${site.host}'],
           }),`,
          [
            {
              name: BROWSER_STEP,
              type: 'browser',
              operator: 'run',
              props: {
                allowedHosts: [site.host],
                steps: [{ do: 'goto', url: `${site.origin}/search?q=mail-received` }],
              },
            },
          ]
        ) as never,
      }
    ),
    { env: { ...browserEnv(), ...scriptRelayEnv }, freshDatabase: true }
  )
  await createAuthenticatedAdmin()

  // WHEN: a message about order CMD-4417 is relayed
  const onMail = await callsOnMail(request, executeQuery, 'CMD-4417')

  // THEN: both calls are refused, and the site was asked for the declared step's page alone
  expect(onMail).toEqual({ steps: REFUSED_ON_MAIL, agent: REFUSED_ON_MAIL })
  const searches = () => site.siteHits().filter((hit) => hit.includes('/search'))
  expect(searches()).toEqual(['GET /search?q=mail-received'])

  // WHEN: the same script is started by a webhook, about order CMD-4418
  const onHook = await callsOnHook(request, executeQuery, 'CMD-4418')

  // THEN: the page of its steps is opened, with the order
  expect(onHook['steps']).toBe('done')
  expect(searches()).toContain('GET /search?q=CMD-4418')
}

test.describe('US-AUTOMATIONS-ACTIONS-BROWSER-003: Safety', () => {
  test(
    'APP-AUTOMATION-ACTION-BROWSER-SAFETY-001: Images, fetch calls and beacons a page sends to a host not in allowedHosts never arrive, while the same page requests to its own host do',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A page that loads an image from the off-list host, fetches from
      // it and sends it a beacon — and loads an image from its own host
      await startServerWithSchema(
        browserApp({
          'probe-unlisted': probeRun(site.origin, 'subresources', [site.host]),
          'probe-listed': probeRun(site.origin, 'subresources', [site.host, site.offListHost]),
        }),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: The page is opened with only its own host listed
      expect((await runBrowserAutomation(request, 'probe-unlisted')).status).toBe('completed')

      // THEN: The off-list host received nothing, and the page's own image arrived
      expect(site.offListHits()).toEqual([])
      expect(site.siteHits()).toContain('GET /__ok?probe=subresources')

      // AND (control): with that host listed, the very same page reaches it
      // three times — so the zero above is the guard, not a silent page
      expect((await runBrowserAutomation(request, 'probe-listed')).status).toBe('completed')
      expect([...site.offListHits()].sort()).toEqual(['GET /image.png', 'GET /xhr', 'POST /beacon'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-SAFETY-002: A redirect, a form post, a meta refresh or a script navigation towards a host not in allowedHosts never arrives, and the run never ends on that host',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: Four pages, each leaving for the off-list host its own way
      const probes = ['redirect', 'form-post', 'meta-refresh', 'script-navigation'] as const
      await startServerWithSchema(
        browserApp({
          ...Object.fromEntries(
            probes.map((probe) => [`leave-by-${probe}`, probeRun(site.origin, probe, [site.host])])
          ),
          ...Object.fromEntries(
            probes.map((probe) => [
              `listed-${probe}`,
              probeRun(site.origin, probe, [site.host, site.offListHost]),
            ])
          ),
        }),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: Each page is opened with only the site listed
      for (const probe of probes) {
        const run = await runBrowserAutomation(request, `leave-by-${probe}`)

        // THEN: The run never ended on the off-list host
        expect(run.output?.url ?? '', probe).not.toContain(site.offListHost)
      }

      // AND: The off-list host received none of the four
      expect(site.offListHits()).toEqual([])

      // AND (control): listed, each of the four routes does arrive
      for (const probe of probes) await runBrowserAutomation(request, `listed-${probe}`)
      expect([...site.offListHits()].sort()).toEqual([
        'GET /meta-refresh',
        'GET /redirected',
        'GET /script-navigation',
        'POST /form-post',
      ])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-SAFETY-003: A WebSocket or a service worker a page opens towards a host not in allowedHosts never reaches it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A page opening a WebSocket to the off-list host, and a page
      // registering a service worker that fetches from it on install
      await startServerWithSchema(
        browserApp({
          'open-socket': probeRun(site.origin, 'websocket', [site.host]),
          'install-worker': probeRun(site.origin, 'service-worker', [site.host]),
          'open-socket-listed': probeRun(site.origin, 'websocket', [site.host, site.offListHost]),
        }),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: Both pages are opened
      await runBrowserAutomation(request, 'open-socket')
      await runBrowserAutomation(request, 'install-worker')

      // THEN: Neither the socket nor the worker reached the off-list host,
      // while both pages loaded their own image
      expect(site.offListHits()).toEqual([])
      expect(site.siteHits()).toContain('GET /__ok?probe=websocket')
      expect(site.siteHits()).toContain('GET /__ok?probe=service-worker')

      // AND (control): with the host listed, the socket does connect
      await runBrowserAutomation(request, 'open-socket-listed')
      expect(site.offListHits()).toEqual(['UPGRADE /socket'])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-SAFETY-004: A window a page opens after a click never opens, and the host it pointed at receives nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A button that opens the partner site in a new window — the
      // partner host even being listed
      await startServerWithSchema(
        browserApp({
          'open-partner': {
            allowedHosts: [site.host, site.offListHost],
            steps: [
              { do: 'goto', url: `${site.origin}/probe/popup` },
              { do: 'click', target: { role: 'button', name: 'Open partner site' } },
              { do: 'waitFor', target: { text: 'probes sent' } },
            ],
          },
        }),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation clicks the button
      const run = await runBrowserAutomation(request, 'open-partner')

      // THEN: The click happened, the run stayed on the page, and no window
      // reached the partner host
      expect(run.status).toBe('completed')
      expect(site.events()).toContainEqual({ kind: 'click', detail: 'popup' })
      expect(run.output?.url).toBe(`${site.origin}/probe/popup`)
      expect(site.offListHits()).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-SAFETY-005: A frame from another origin does not load, nothing it would fetch arrives, and a step targeting an element inside it fails with frame_cross_origin',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A checkout page framing a payment form from the identity
      // provider's origin (a listed host), which would itself load an image,
      // a fetch and a WebSocket from the off-list host
      await startServerWithSchema(
        browserApp({
          'pay-in-frame': {
            allowedHosts: [site.host, site.idpHost],
            steps: [
              { do: 'goto', url: `${site.origin}/frames` },
              { do: 'click', target: { role: 'button', name: 'Pay now' }, timeoutMs: 3000 },
            ],
          },
        }),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation tries to click inside that frame
      const run = await runBrowserAutomation(request, 'pay-in-frame')

      // THEN: The step fails with frame_cross_origin
      expect(run.status).toBe('failed')
      expect(run.error).toContain('frame_cross_origin')

      // AND: The frame never loaded, and nothing it would fetch arrived —
      // while the same page's own frame did load
      expect(site.idpHits()).not.toContain('GET /frame-cross')
      expect(site.offListHits()).toEqual([])
      expect(site.siteHits()).toContain('GET /frame-inner')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-SAFETY-006: A templated address that resolves to a host not in allowedHosts fails the step with host_not_allowed before the browser goes there',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation that opens whatever address the trigger names
      await startServerWithSchema(
        browserApp({
          'open-given-page': {
            allowedHosts: [site.host],
            steps: [{ do: 'goto', url: '{{trigger.data.url}}' }],
          },
        }),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: The trigger names a page on the off-list host
      const refused = await runBrowserAutomation(request, 'open-given-page', {
        url: `${site.offListOrigin}/account/delete`,
      })

      // THEN: The step fails with host_not_allowed, and the host saw nothing
      expect(refused.status).toBe('failed')
      expect(refused.error).toContain('host_not_allowed')
      expect(site.offListHits()).toEqual([])

      // AND (control): a page on the listed host opens
      const allowed = await runBrowserAutomation(request, 'open-given-page', {
        url: `${site.origin}/declarations/new`,
      })
      expect(allowed.status).toBe('completed')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-SAFETY-007: An address on a private network is refused unless the operator allows private outbound calls',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A server with the default outbound posture (private networks
      // refused), and an automation whose only listed host is the loopback
      // test site — every other spec reaches it because the harness opts in
      await startServerWithSchema(
        browserApp({
          'open-internal-page': {
            allowedHosts: [site.host],
            steps: [{ do: 'goto', url: `${site.origin}/declarations/new` }],
          },
        }),
        { env: { ...browserEnv(), ...GUARDED_OUTBOUND } }
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const run = await runBrowserAutomation(request, 'open-internal-page')

      // THEN: The address is refused as private, naming the operator's opt-in,
      // and the site received nothing
      expect(run.status).toBe('failed')
      expect(run.error).toMatch(/private/i)
      expect(run.error).toContain('SOVRIUM_ALLOW_PRIVATE_OUTBOUND')
      expect(site.siteHits()).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-SAFETY-008: A failure at or after an irreversible click is never retried, by the step retry or the automation retry, and the site receives one submission',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A site that records the declaration and then answers with an
      // error page, and an automation with retries on the step and on itself
      site.failNextConfirmation()
      await startServerWithSchema(
        {
          ...browserApp({}),
          automations: [
            {
              name: 'submit-declaration',
              trigger: { type: 'webhook', method: 'POST' },
              retry: { maxAttempts: 3 },
              actions: [
                {
                  name: 'browse',
                  type: 'browser',
                  operator: 'run',
                  retry: { maxAttempts: 3 },
                  props: {
                    allowedHosts: [site.host],
                    steps: [
                      ...fillDeclaration(site.origin),
                      {
                        do: 'click',
                        target: { role: 'button', name: 'Submit declaration' },
                        irreversible: true,
                      },
                      { do: 'assert', target: { role: 'heading' }, text: 'Declaration received' },
                    ],
                  },
                },
              ],
            },
          ],
        } as never,
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs and its confirmation check fails
      const run = await runBrowserAutomation(request, 'submit-declaration', { period: '2026-09' })

      // THEN: The run fails, and the site received exactly one declaration —
      // neither retry replayed the click
      expect(run.status).not.toBe('completed')
      await expect.poll(() => site.submissions().length, { timeout: 5000 }).toBe(1)
      await new Promise((resolve) => setTimeout(resolve, 1500))
      expect(site.submissions()).toHaveLength(1)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-SAFETY-009: A second run with an idempotencyKey that already went through skips the whole browser run, opening no page, and returns the reference stored the first time',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation keyed on the declaration period
      await startServerWithSchema(
        browserApp({
          'submit-declaration': {
            allowedHosts: [site.host],
            idempotencyKey: 'declaration-{{trigger.data.period}}',
            steps: [
              ...fillDeclaration(site.origin),
              {
                do: 'click',
                target: { role: 'button', name: 'Submit declaration' },
                irreversible: true,
              },
              { do: 'assert', url: '/confirmation' },
              { do: 'extract', target: { testId: 'reference' }, as: 'reference' },
            ],
          },
        }),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()
      const first = await runBrowserAutomation(request, 'submit-declaration', { period: '2026-09' })
      expect(first.output?.reference).toBe('REF-0001')

      // WHEN: The same period is submitted again
      const hitsBefore = site.siteHits().length
      const second = await runBrowserAutomation(request, 'submit-declaration', {
        period: '2026-09',
      })

      // THEN: The second run skipped the whole browser run — the site saw no
      // request at all, not even the form — and returned the first reference
      expect(second.status).toBe('completed')
      expect(second.output?.skipped).toBe('already-submitted')
      expect(second.output?.reference).toBe('REF-0001')
      expect(site.siteHits()).toHaveLength(hitsBefore)
      expect(site.submissions()).toHaveLength(1)

      // AND (control): another period goes through
      const october = await runBrowserAutomation(request, 'submit-declaration', {
        period: '2026-10',
      })
      expect(october.output?.reference).toBe('REF-0002')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-SAFETY-010: A run stopped after its irreversible click without confirming it leaves its key with an unknown outcome, and the next run with that key reports it and submits nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A site that records the declaration but shows an error instead
      // of the confirmation, so the run cannot tell whether it went through
      site.failNextConfirmation()
      await startServerWithSchema(
        browserApp({
          'submit-declaration': {
            allowedHosts: [site.host],
            idempotencyKey: 'declaration-{{trigger.data.period}}',
            steps: [
              ...fillDeclaration(site.origin),
              {
                do: 'click',
                target: { role: 'button', name: 'Submit declaration' },
                irreversible: true,
              },
              { do: 'assert', url: '/confirmation' },
              { do: 'extract', target: { testId: 'reference' }, as: 'reference' },
            ],
          },
        }),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()
      const first = await runBrowserAutomation(request, 'submit-declaration', { period: '2026-09' })
      expect(first.status).toBe('failed')
      expect(first.error).toMatch(/outcome_unknown|unknown outcome/)
      expect(site.submissions()).toHaveLength(1)

      // WHEN: The automation runs again for the same period
      const second = await runBrowserAutomation(request, 'submit-declaration', {
        period: '2026-09',
      })

      // THEN: It reports the unknown outcome for a person to check, and the
      // site received nothing more
      expect(second.status).toBe('failed')
      expect(second.error).toMatch(/outcome_unknown|unknown outcome/)
      expect(site.submissions()).toHaveLength(1)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-SAFETY-011: confirm pauses the run with a screenshot of the filled form; once approved, the same browser clicks and the site receives one submission',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery, storage }) => {
      // GIVEN: An automation that asks before submitting
      await startServerWithSchema(
        browserApp({
          'submit-declaration': {
            allowedHosts: [site.host],
            steps: [
              ...fillDeclaration(site.origin, '{{trigger.data.amount}}'),
              {
                do: 'click',
                target: { role: 'button', name: 'Submit declaration' },
                irreversible: true,
                confirm: { message: 'Submit the declaration for {{trigger.data.period}}?' },
              },
              { do: 'assert', url: '/confirmation' },
            ],
          },
        }),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const parked = await runBrowserAutomation(request, 'submit-declaration', {
        period: '2026-09',
        amount: '1480.00',
      })

      // THEN: It waits for approval, having submitted nothing, with a picture
      // of the filled form stored
      expect(parked.status).toBe('waiting-approval')
      expect(site.submissions()).toEqual([])
      const shot = /"key":"([^"]+\.png)"/.exec(parked.raw)?.[1]
      expect(shot, 'the parked run names a screenshot').toBeDefined()
      expect((await storage.getFile(String(shot))).content.subarray(1, 4).toString()).toBe('PNG')

      // WHEN: An admin approves
      const approvalId = await pendingApprovalOf(executeQuery, parked.runId)
      const approve = await request.post(
        `/api/automations/runs/${parked.runId}/approvals/${approvalId}/approve`
      )
      expect(approve.status()).toBe(200)

      // THEN: The run completes, and the site received the form as it was
      // filled before the pause — the same browser clicked, nothing re-typed
      await expect
        .poll(async () => (await readBrowserRun(request, parked.runId)).status, { timeout: 30_000 })
        .toBe('completed')
      expect(site.submissions()).toHaveLength(1)
      expect(site.submissions()[0]).toMatchObject({ period: '2026-09', amount: '1480.00' })
      expect(site.siteHits().filter((hit) => hit === 'GET /declarations/new')).toHaveLength(1)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-SAFETY-012: A rejected confirm submits nothing and ends the run',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: A run parked on its confirmation
      await startServerWithSchema(
        browserApp({
          'submit-declaration': {
            allowedHosts: [site.host],
            steps: [
              ...fillDeclaration(site.origin),
              {
                do: 'click',
                target: { role: 'button', name: 'Submit declaration' },
                irreversible: true,
                confirm: { message: 'Submit the declaration?' },
              },
            ],
          },
        }),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()
      const parked = await runBrowserAutomation(request, 'submit-declaration', {
        period: '2026-09',
      })
      expect(parked.status).toBe('waiting-approval')

      // WHEN: An admin rejects it
      const approvalId = await pendingApprovalOf(executeQuery, parked.runId)
      const reject = await request.post(
        `/api/automations/runs/${parked.runId}/approvals/${approvalId}/reject`
      )
      expect(reject.status()).toBe(200)

      // THEN: The run ends without completing, and the site received nothing
      await expect
        .poll(async () => (await readBrowserRun(request, parked.runId)).status, { timeout: 30_000 })
        .not.toBe('waiting-approval')
      expect((await readBrowserRun(request, parked.runId)).status).not.toBe('completed')
      expect(site.submissions()).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-SAFETY-013: A confirm nobody answers within its time limit abandons the run, closes the browser and submits nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A confirmation that waits 3 seconds at most
      await startServerWithSchema(
        browserApp({
          'submit-declaration': {
            allowedHosts: [site.host],
            steps: [
              ...fillDeclaration(site.origin),
              {
                do: 'click',
                target: { role: 'button', name: 'Submit declaration' },
                irreversible: true,
                confirm: { message: 'Submit the declaration?', timeout: '3s' },
              },
            ],
          },
        }),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: The run parks and nobody answers
      const parked = await runBrowserAutomation(request, 'submit-declaration', {
        period: '2026-09',
      })
      expect(parked.status).toBe('waiting-approval')

      // THEN: The run is abandoned without completing…
      await expect
        .poll(async () => (await readBrowserRun(request, parked.runId)).status, { timeout: 60_000 })
        .not.toBe('waiting-approval')
      const abandoned = await readBrowserRun(request, parked.runId)
      expect(abandoned.status).not.toBe('completed')
      expect(abandoned.error).toMatch(/abandon|timed? ?out/i)

      // AND: …and nothing was submitted
      expect(site.submissions()).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-SAFETY-019: a rejected confirm on a minimal trigger ends the run with its row alone',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a run of a minimal trigger, parked on its confirmation
      await startServerWithSchema(minimalHistory(submitBehindConfirm()), { env: browserEnv() })
      await createAuthenticatedAdmin()
      const parked = await runBrowserAutomation(request, 'submit-declaration', {
        period: '2026-09',
      })
      expect(parked.status).toBe('waiting-approval')

      // WHEN: an admin rejects it
      const approvalId = await pendingApprovalOf(executeQuery, parked.runId)
      const reject = await request.post(
        `/api/automations/runs/${parked.runId}/approvals/${approvalId}/reject`
      )
      expect(reject.status()).toBe(200)

      // THEN: the run is rejected, and keeps neither its event nor its steps
      await expect
        .poll(async () => keptByRun(executeQuery, parked.runId), { timeout: 30_000 })
        .toEqual({ status: 'rejected', holdsEvent: false, steps: 0 })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-SAFETY-020: a confirm nobody answers on a minimal trigger abandons the run with its row alone',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a run of a minimal trigger whose confirmation waits 3 seconds at most
      await startServerWithSchema(minimalHistory(submitBehindConfirm('3s')), { env: browserEnv() })
      await createAuthenticatedAdmin()

      // WHEN: the run parks and nobody answers
      const parked = await runBrowserAutomation(request, 'submit-declaration', {
        period: '2026-09',
      })
      expect(parked.status).toBe('waiting-approval')

      // THEN: the run fails, and keeps neither its event nor its steps
      await expect
        .poll(async () => keptByRun(executeQuery, parked.runId), { timeout: 60_000 })
        .toEqual({ status: 'failed', holdsEvent: false, steps: 0 })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-SAFETY-021: a run cancelled while it waits on a confirm stays cancelled once the confirm time limit passes, and submits nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a declaration parked on a confirmation that waits 3 seconds at most
      await startServerWithSchema(submitBehindConfirm('3s'), { env: browserEnv() })
      await createAuthenticatedAdmin()
      const parked = await runBrowserAutomation(request, 'submit-declaration', {
        period: '2026-10',
      })
      expect(parked.status).toBe('waiting-approval')

      // WHEN: an admin cancels the run while it waits
      const cancel = await request.post(`/api/automations/runs/${parked.runId}/cancel`)
      expect(cancel.status()).toBe(200)
      await expect
        .poll(async () => (await readBrowserRun(request, parked.runId)).status, { timeout: 10_000 })
        .toBe('cancelled')

      // AND: the confirm time limit passes, with a margin for the hold to expire
      await new Promise((resolve) => setTimeout(resolve, 8000))

      // THEN: the run is still cancelled, not rewritten as failed by the expired hold
      const after = await readBrowserRun(request, parked.runId)
      expect(after.status).toBe('cancelled')
      expect(after.error ?? '').not.toMatch(/abandon/i)
      // AND: nothing was submitted
      expect(site.submissions()).toEqual([])
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-SAFETY-014: A confirm time limit longer than the operator hold limit fails validation when the app starts',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A confirmation that would hold the browser 15 minutes, against
      // the default 10-minute hold limit
      const app = browserApp({
        'submit-declaration': {
          allowedHosts: ['portal.example.com'],
          steps: [
            { do: 'goto', url: 'https://portal.example.com/declarations/new' },
            {
              do: 'click',
              target: { role: 'button', name: 'Submit declaration' },
              irreversible: true,
              confirm: { message: 'Submit the declaration?', timeout: '15m' },
            },
          ],
        },
      })

      // WHEN / THEN: The app refuses to start, naming the hold limit
      await expect(startServerWithSchema(app, { env: browserEnv() })).rejects.toThrow(
        /BROWSER_HOLD_MAX_MS/
      )
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-SAFETY-015: A page cannot open a WebRTC connection, from its own script or from a frame it creates, and no byte reaches a server the page names',
    { tag: ['@spec', '@domain:automations'] },
    async ({ page, request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: Three pages whose script opens a WebRTC connection with a data
      // channel, naming as its TURN relay over TCP a server no config lists —
      // from the page itself, from an about:blank frame it creates, and from a
      // srcdoc frame — and only the site listed
      await startServerWithSchema(
        browserApp(
          Object.fromEntries(
            RELAY_PROBES.map((probe) => [
              `dial-${probe}`,
              relayRun(site.origin, probe, [site.host]),
            ])
          )
        ),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: Each page is opened and kept open long enough for the
      // connection's candidates to be gathered
      for (const probe of RELAY_PROBES) {
        const run = await runBrowserAutomation(request, `dial-${probe}`)
        expect(run.status, probe).toBe('completed')
      }

      // THEN: The relay never saw a connection, nor a byte — while each page
      // loaded its own image from the site
      expect(site.relayHits()).toEqual({ connections: 0, bytes: 0 })
      for (const probe of RELAY_PROBES) {
        expect(site.siteHits()).toContain(`GET /__ok?probe=${probe}`)
      }

      // AND (control, the relay): a connection from the test itself is counted,
      // with its bytes — so the zero above is not a deaf listener
      await dialRelayDirectly(site.relayHost, 20)
      await expect.poll(() => site.relayHits()).toEqual({ connections: 1, bytes: 20 })

      // AND (control, the pages): the same three pages opened in a browser
      // Sovrium does not drive do reach the relay — so the zero above is the
      // guard, not a page that never dials
      for (const probe of RELAY_PROBES) {
        const before = site.relayHits().connections
        await page.goto(`${site.origin}/probe/${probe}`)
        await expect
          .poll(() => site.relayHits().connections, { message: probe, timeout: 10_000 })
          .toBeGreaterThan(before)
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-SAFETY-016: An irreversible click whose element is never found leaves its idempotencyKey free, and the next run with that key submits',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: An automation keyed on the declaration period that opens the
      // page the trigger names, fills the form when it is there, then clicks
      // the irreversible submit
      await startServerWithSchema(
        browserApp({
          'submit-declaration': {
            allowedHosts: [site.host],
            idempotencyKey: 'declaration-{{trigger.data.period}}',
            steps: [
              { do: 'goto', url: `${site.origin}/{{trigger.data.page}}` },
              ...fillDeclaration(site.origin)
                .slice(1)
                .map((step) => ({ ...step, optional: true, timeoutMs: OPTIONAL_STEP_TIMEOUT_MS })),
              {
                do: 'click',
                target: { role: 'button', name: 'Submit declaration' },
                irreversible: true,
                timeoutMs: 2000,
              },
              { do: 'assert', url: '/confirmation' },
              { do: 'extract', target: { testId: 'reference' }, as: 'reference' },
            ],
          },
        }),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: The first run lands on the maintenance page, where the submit
      // button never appears
      const first = await runBrowserAutomation(request, 'submit-declaration', {
        period: '2026-09',
        page: 'maintenance',
      })

      // THEN: It fails because the button was not found — not with an unknown
      // outcome — and the key is not held
      expect(first.status).toBe('failed')
      expect(first.error).toContain('Submit declaration')
      expect(first.error).not.toMatch(/outcome_unknown/)
      expect(site.submissions()).toEqual([])
      const held = await executeQuery(
        `SELECT s.value FROM system.automation_state s
         JOIN system.automation_definitions d ON d.id = s.automation_id
         WHERE d.name = $1 AND s.key = $2`,
        ['submit-declaration', 'browser-submission:browse:declaration-2026-09']
      )
      expect(JSON.stringify(held.rows)).not.toContain('pending')

      // WHEN: The form is back and the same period runs again
      const second = await runBrowserAutomation(request, 'submit-declaration', {
        period: '2026-09',
        page: 'declarations/new',
      })

      // THEN: It submits once and returns the reference
      expect(second.status, second.error).toBe('completed')
      expect(second.output?.reference).toBe('REF-0001')
      expect(site.submissions()).toHaveLength(1)

      // AND (control): a third run with the key now used skips, as SAFETY-009 says
      const third = await runBrowserAutomation(request, 'submit-declaration', {
        period: '2026-09',
        page: 'declarations/new',
      })
      expect(third.output?.skipped).toBe('already-submitted')
      expect(site.submissions()).toHaveLength(1)
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ONE test: the start-up refusal (014) first, then one server for the
  // allowlist and submission criteria, then a reboot with the default
  // outbound posture for the private-network criterion (007). Hits and
  // submissions are cumulative, so each step reads what it added.
  // ==========================================================================

  test(
    'APP-AUTOMATION-ACTION-BROWSER-SAFETY-017: An address whose host name resolves to a private network is refused like a private address, before the browser opens it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A server with the default outbound posture, and an automation
      // whose only listed host is `declarations.intranet.test` — a name that
      // spells nothing private but resolves to the loopback test site, as an
      // internal portal's name resolves to its intranet address
      const port = new URL(site.origin).port
      await startServerWithSchema(
        browserApp({
          'open-named-internal-page': {
            allowedHosts: [`declarations.intranet.test:${port}`],
            steps: [
              { do: 'goto', url: `http://declarations.intranet.test:${port}/declarations/new` },
            ],
          },
        }),
        {
          env: {
            ...browserEnv(),
            ...GUARDED_OUTBOUND,
            SOVRIUM_TEST_RESOLVE_HOST: 'declarations.intranet.test=127.0.0.1',
          },
        }
      )
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const run = await runBrowserAutomation(request, 'open-named-internal-page')

      // THEN: The address is refused as private, naming the operator's opt-in, and the site
      // received nothing
      expect(run.status).toBe('failed')
      expect(run.error).toMatch(/private/i)
      expect(run.error).toContain('SOVRIUM_ALLOW_PRIVATE_OUTBOUND')
      expect(site.siteHits()).toEqual([])
    }
  )

  test(
    "APP-AUTOMATION-ACTION-BROWSER-SAFETY-018: A WebSocket a page opens to an allowed host whose name resolves to a private network never reaches it, while a socket to the page's own host does",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      test.setTimeout(120_000)
      // GIVEN: A live-orders page on portal.partner.test that opens a socket to
      // its own host and one to socket-relay.intranet.test — both listed in
      // allowedHosts, the relay's name resolving to a private address
      const pages = await startRelayPageServer()
      const chrome = await launchMappedChrome()
      const hosts = [`${MAPPED_PAGE_HOST}:${pages.port}`, `${PRIVATE_RELAY_HOST}:${pages.port}`]
      const app = browserApp({
        'watch-live-orders': {
          allowedHosts: hosts,
          steps: [
            { do: 'goto', url: `http://${MAPPED_PAGE_HOST}:${pages.port}/orders/live` },
            { do: 'waitFor', target: { text: 'probes sent' }, timeoutMs: 10_000 },
          ],
        },
      })
      const env = {
        ...browserEnv(),
        BROWSER_CHROME_PATH: '',
        BROWSER_CDP_URL: chrome.cdpUrl,
        SOVRIUM_TEST_RESOLVE_HOST: `${PRIVATE_RELAY_HOST}=127.0.0.1`,
      }
      try {
        await startServerWithSchema(app, { env: { ...env, ...GUARDED_OUTBOUND } })
        await createAuthenticatedAdmin()

        // WHEN: The page is opened with the guard on
        const run = await runBrowserAutomation(request, 'watch-live-orders')
        expect(run.status, run.error ?? '').toBe('completed')

        // THEN: The socket to the relay never arrived
        expect(pages.upgradesTo(PRIVATE_RELAY_HOST)).toBe(0)

        // AND (in-run control): the socket to the page's own host did, so the
        // zero above is the policy, not a page that opened no socket
        expect(pages.upgradesTo(MAPPED_PAGE_HOST)).toBeGreaterThan(0)

        // AND (control): with private outbound calls allowed, the very same page
        // reaches the relay — so the name, not the setup, is what was refused
        await startServerWithSchema(app, {
          env: { ...env, SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1' },
          freshDatabase: true,
        })
        await createAuthenticatedAdmin()
        await runBrowserAutomation(request, 'watch-live-orders')
        expect(pages.upgradesTo(PRIVATE_RELAY_HOST)).toBeGreaterThan(0)
      } finally {
        await chrome.close()
        await pages.close()
      }
    }
  )

  test(
    "APP-AUTOMATION-ACTION-BROWSER-SAFETY-022: On the desktop app's built-in browser, a step that ends outside allowedHosts, or whose address cannot be established, fails the run, and nothing is typed there",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      test.skip(process.platform !== 'darwin', 'the built-in browser exists on macOS only')
      test.setTimeout(120_000)
      // GIVEN: The desktop app with its built-in browser, and a shop listed in
      // allowedHosts that leads to a host which is not
      const { shop, outside, close } = await startShopAndOutsideHost()
      try {
        await startServerWithSchema(orderRuns(shop), { env: builtInBrowserEnv() })
        await createAuthenticatedAdmin()

        // WHEN (control): A run follows a link that stays in the shop
        const stayed = await runBrowserAutomation(request, 'order-in-the-shop')

        // THEN: It types the order number there
        expect(stayed.status, stayed.error).toBe('completed')
        expect(shop.typed()).toContain('PO-2041')

        // WHEN: A run ends a step on the other host: on a page that describes itself
        // as the shop, on one reached while an optional step was being skipped, or
        // on one that never finishes loading
        for (const automation of [
          'order-from-the-catalogue',
          'order-after-a-move',
          'order-from-the-archive',
        ]) {
          const left = await runBrowserAutomation(request, automation)

          // THEN: That very step fails with host_not_allowed, before the order is typed
          expect(left.status, automation).toBe('failed')
          expect(left.error, automation).toMatch(/step 2 .*host_not_allowed/)
        }

        // AND: The other host never received the order number, nor any part of it
        expect(outside.typed()).toEqual([])
      } finally {
        await close()
      }
    }
  )

  test(
    "APP-AUTOMATION-ACTION-BROWSER-SAFETY-023: On the desktop app's built-in browser, a click, a check or a dismiss is made only while the page is on a host in allowedHosts, even when the page is back on the list before the step ends",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      test.skip(process.platform !== 'darwin', 'the built-in browser exists on macOS only')
      test.setTimeout(180_000)
      // GIVEN: The desktop app with its built-in browser, and a shop whose delivery
      // page moves to the carrier's site, which returns to the shop once it is used
      const { shop, carrier, close } = await startShopAndCarrier()
      try {
        await startServerWithSchema(deliveryRuns(shop, carrier), { env: builtInBrowserEnv() })
        await createAuthenticatedAdmin()

        for (const [gesture, { acted }] of Object.entries(DELIVERY_GESTURES)) {
          // WHEN (control): The carrier is listed too
          const listed = await runBrowserAutomation(request, `${gesture}-with-the-carrier-listed`)

          // THEN: The step reaches the carrier's page, and the run goes on
          expect(listed.status, `${gesture}: ${listed.error}`).toBe('completed')
          expect(carrier.uses(), gesture).toContain(acted)
          const before = carrier.uses().length

          // WHEN: Only the shop is listed
          const held = await runBrowserAutomation(request, gesture)

          // THEN: That step fails with host_not_allowed, and nothing was used at the carrier's
          expect(held.status, gesture).toBe('failed')
          expect(held.error, gesture).toMatch(/step 2 .*host_not_allowed/)
          expect(carrier.uses().slice(before), gesture).toEqual([])
        }
      } finally {
        await close()
      }
    }
  )

  test(
    "APP-AUTOMATION-ACTION-BROWSER-SAFETY-024: On the desktop app's built-in browser, a click held for approval is checked against allowedHosts again when it is released, and is not made on a page that moved off the list meanwhile",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      test.skip(process.platform !== 'darwin', 'the built-in browser exists on macOS only')
      test.setTimeout(120_000)
      // GIVEN: The desktop app with its built-in browser, and an order whose last
      // click waits for a person's approval
      const { shop, carrier, leaveCheckout, close } = await startShopAndCarrier()
      try {
        await startServerWithSchema(deliveryRuns(shop, carrier), { env: builtInBrowserEnv() })
        await createAuthenticatedAdmin()

        // WHEN (control): The order is approved while the page is still in the shop
        const stayed = await runBrowserAutomation(request, 'place-order')
        expect(stayed.status, stayed.error).toBe('waiting-approval')
        await approveRun(request, executeQuery, stayed.runId)

        // THEN: The click is made there, once
        await expectRunToEnd(request, stayed.runId, 'completed')
        expect(shop.uses()).toEqual(['/used?by=order'])

        // WHEN: The page moves to a host off the list while the next order waits,
        // and the order is approved then
        const moved = await runBrowserAutomation(request, 'place-order')
        expect(moved.status, moved.error).toBe('waiting-approval')
        leaveCheckout()
        await expect.poll(() => carrier.hits(), { timeout: 15_000 }).toContain('/checkout')
        await approveRun(request, executeQuery, moved.runId)

        // THEN: The run fails with host_not_allowed, and the click was made nowhere
        await expectRunToEnd(request, moved.runId, 'failed')
        expect((await readBrowserRun(request, moved.runId)).error).toContain('host_not_allowed')
        expect(carrier.uses()).toEqual([])
        expect(shop.uses()).toEqual(['/used?by=order'])
      } finally {
        await close()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-SAFETY-025: A page that names addresses for the browser to load ahead of a visit reaches the hosts in allowedHosts only: any other receives no request and no connection',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A catalogue whose pages each name one address of the supplier's
      // site, in every way a page can, and runs with and without that site listed
      const { catalogue, supplier } = await startCatalogue()
      await startServerWithSchema(
        browserApp({
          ...catalogueRuns(catalogue.origin, 'unlisted', [catalogue.host]),
          ...catalogueRuns(catalogue.origin, 'listed', [catalogue.host, supplier.host]),
        }),
        { env: browserEnv() }
      )
      await createAuthenticatedAdmin()

      // WHEN: Every page is opened with only the catalogue listed
      await runCatalogue(request, 'unlisted')

      // THEN: Nothing reached the supplier's site, not even a connection
      expect(supplier.hits()).toEqual([])
      expect(supplier.connections()).toBe(0)

      // AND (control): with that site listed, the same pages have it loaded
      await runCatalogue(request, 'listed')
      expect(supplier.hits()).toEqual(
        expect.arrayContaining(['GET /list', 'GET /link', 'GET /header', 'GET /script'])
      )
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-SAFETY-026: A page the browser loaded ahead of a visit is held, once opened, like any other: it opens no socket to an unlisted host and starts no worker',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A shop whose front page has its order page loaded ahead; the order
      // page opens a socket to a tracker off the list, and starts a worker
      const { shop, tracker } = await startShopAndTracker()
      await startServerWithSchema(browserApp({ order: orderRun(shop) }), { env: browserEnv() })
      await createAuthenticatedAdmin()

      // WHEN: The automation follows the link to the order page
      const run = await runBrowserAutomation(request, 'order')

      // THEN: The page opened, and its script ran once
      expect(run.status, run.error).toBe('completed')
      expect(run.output?.url).toBe(`${shop.origin}/order`)
      expect(run.output?.extracted?.['heading']).toBe('Your order')
      expect(shop.hits().filter((hit) => hit === 'GET /opened')).toHaveLength(1)

      // AND: No worker sent anything, and the tracker saw no connection
      expect(shop.hits()).not.toContain('POST /from-a-worker')
      expect(tracker.hits()).toEqual([])
      expect(tracker.connections()).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-SAFETY-027: An address named ahead of a visit on a listed host of a private network receives nothing unless the operator allows that host',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A server that refuses private networks except for the catalogue's
      // own address, and runs that list the supplier's site, private too
      const { catalogue, supplier } = await startCatalogue()
      await startServerWithSchema(
        browserApp(catalogueRuns(catalogue.origin, 'listed', [catalogue.host, supplier.host])),
        {
          env: {
            ...browserEnv(),
            ...GUARDED_OUTBOUND,
            SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: catalogue.host,
          },
        }
      )
      await createAuthenticatedAdmin()

      // WHEN: Every page of the catalogue is opened
      await runCatalogue(request, 'listed')

      // THEN: The catalogue answered, and nothing reached the supplier's site
      expect(catalogue.hits()).toContain('GET /by-list')
      expect(supplier.hits()).toEqual([])
      expect(supplier.connections()).toBe(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-SAFETY-028: With an outbound proxy set, the pages and the sockets of a browser run go through it, with its login',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A server that refuses private networks and sends its requests
      // through the operator's proxy, the only way to the partner's shop
      const { shop, proxy } = await startProxiedShop()
      await startServerWithSchema(proxiedShopApp(), {
        env: { ...browserEnv(), ...GUARDED_OUTBOUND, SOVRIUM_EGRESS_PROXY: proxy.url },
      })
      await createAuthenticatedAdmin()

      // WHEN: The automation opens the shop
      const run = await runBrowserAutomation(request, 'visit-the-partner')

      // THEN: The page showed, and the proxy carried it and its socket
      expect(run.status, run.error).toBe('completed')
      expect(run.output?.extracted?.['heading']).toBe('Partner shop')
      expect(proxy.asked()).toContain(`GET http://${PROXIED_SHOP_HOST}/`)
      expect(proxy.asked()).toContain(`CONNECT ${PROXIED_SHOP_HOST}:80`)
      expect(shop.hits()).toContain('UPGRADE /live')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-SAFETY-029: In a run started by received mail, a script opens no page, whether it plays steps or hands a goal to an agent, while a browser step of the automation opens its own, and the same script started by a webhook opens the page',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a script that looks an order up on the partner's site, by steps and through an agent, and a browser step after it
      // WHEN: a message about an order is relayed, then the same script is started by a webhook
      // THEN: the first run is refused both calls and opens the declared step's page alone, and the second opens its own (see expectScriptToOpenNoPageOnMail)
      await expectScriptToOpenNoPageOnMail({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        executeQuery,
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-BROWSER-SAFETY-REGRESSION: A developer submits a form once behind an approval, and a replay of the same run submits nothing',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      storage,
    }) => {
      // Many browser runs, one after another: a slow machine needs more than the default limit.
      test.setTimeout(300_000)
      const submitClick = {
        do: 'click',
        target: { role: 'button', name: 'Submit declaration' },
        irreversible: true,
      }

      let ahead: Awaited<ReturnType<typeof startCatalogue>>
      let ordering: Awaited<ReturnType<typeof startShopAndTracker>>

      await test.step('APP-AUTOMATION-ACTION-BROWSER-SAFETY-014: a confirm longer than the hold limit is refused', async () => {
        const app = browserApp({
          'submit-declaration': {
            allowedHosts: ['portal.example.com'],
            steps: [
              { do: 'goto', url: 'https://portal.example.com/declarations/new' },
              { ...submitClick, confirm: { message: 'Submit the declaration?', timeout: '15m' } },
            ],
          },
        })
        await expect(startServerWithSchema(app, { env: browserEnv() })).rejects.toThrow(
          /BROWSER_HOLD_MAX_MS/
        )
      })

      await test.step('Setup: start the guarded portal automations', async () => {
        const navigations = ['redirect', 'form-post', 'meta-refresh', 'script-navigation'] as const
        ahead = await startCatalogue()
        ordering = await startShopAndTracker()
        const keyed = (key: string) => ({
          allowedHosts: [site.host],
          idempotencyKey: `${key}-{{trigger.data.period}}`,
          steps: [
            ...fillDeclaration(site.origin),
            submitClick,
            { do: 'assert', url: '/confirmation' },
            { do: 'extract', target: { testId: 'reference' }, as: 'reference' },
          ],
        })
        await startServerWithSchema(
          {
            ...browserApp({
              'probe-unlisted': probeRun(site.origin, 'subresources', [site.host]),
              'probe-listed': probeRun(site.origin, 'subresources', [site.host, site.offListHost]),
              ...Object.fromEntries(
                navigations.flatMap((probe) => [
                  [`leave-by-${probe}`, probeRun(site.origin, probe, [site.host])],
                  [`listed-${probe}`, probeRun(site.origin, probe, [site.host, site.offListHost])],
                ])
              ),
              'open-socket': probeRun(site.origin, 'websocket', [site.host]),
              'install-worker': probeRun(site.origin, 'service-worker', [site.host]),
              'open-socket-listed': probeRun(site.origin, 'websocket', [
                site.host,
                site.offListHost,
              ]),
              'open-partner': {
                allowedHosts: [site.host, site.offListHost],
                steps: [
                  { do: 'goto', url: `${site.origin}/probe/popup` },
                  { do: 'click', target: { role: 'button', name: 'Open partner site' } },
                  { do: 'waitFor', target: { text: 'probes sent' } },
                ],
              },
              'pay-in-frame': {
                allowedHosts: [site.host, site.idpHost],
                steps: [
                  { do: 'goto', url: `${site.origin}/frames` },
                  { do: 'click', target: { role: 'button', name: 'Pay now' }, timeoutMs: 3000 },
                ],
              },
              'open-given-page': {
                allowedHosts: [site.host],
                steps: [{ do: 'goto', url: '{{trigger.data.url}}' }],
              },
              ...Object.fromEntries(
                RELAY_PROBES.map((probe) => [
                  `dial-${probe}`,
                  relayRun(site.origin, probe, [site.host]),
                ])
              ),
              ...catalogueRuns(ahead.catalogue.origin, 'unlisted', [ahead.catalogue.host]),
              ...catalogueRuns(ahead.catalogue.origin, 'listed', [
                ahead.catalogue.host,
                ahead.supplier.host,
              ]),
              order: orderRun(ordering.shop),
              'submit-keyed': keyed('declaration'),
              'submit-unconfirmed': keyed('uncertain'),
              'submit-confirmed': {
                allowedHosts: [site.host],
                steps: [
                  ...fillDeclaration(site.origin, '{{trigger.data.amount}}'),
                  {
                    ...submitClick,
                    confirm: { message: 'Submit the declaration for {{trigger.data.period}}?' },
                  },
                  { do: 'assert', url: '/confirmation' },
                ],
              },
              'submit-rejected': {
                allowedHosts: [site.host],
                steps: [
                  ...fillDeclaration(site.origin),
                  { ...submitClick, confirm: { message: 'Submit?' } },
                ],
              },
              'submit-unanswered': {
                allowedHosts: [site.host],
                steps: [
                  ...fillDeclaration(site.origin),
                  { ...submitClick, confirm: { message: 'Submit?', timeout: '3s' } },
                ],
              },
            }),
          } as never,
          { env: browserEnv() }
        )
        await createAuthenticatedAdmin()
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-SAFETY-001: unlisted subresources never arrive', async () => {
        const from = site.offListHits().length
        await runBrowserAutomation(request, 'probe-unlisted')
        expect(newHits(from)).toEqual([])
        expect(site.siteHits()).toContain('GET /__ok?probe=subresources')
        await runBrowserAutomation(request, 'probe-listed')
        expect([...newHits(from)].sort()).toEqual(['GET /image.png', 'GET /xhr', 'POST /beacon'])
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-SAFETY-002: unlisted navigations never arrive', async () => {
        const probes = ['redirect', 'form-post', 'meta-refresh', 'script-navigation'] as const
        const from = site.offListHits().length
        for (const probe of probes) {
          const run = await runBrowserAutomation(request, `leave-by-${probe}`)
          expect(run.output?.url ?? '', probe).not.toContain(site.offListHost)
        }
        expect(newHits(from)).toEqual([])
        for (const probe of probes) await runBrowserAutomation(request, `listed-${probe}`)
        expect(newHits(from)).toHaveLength(4)
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-SAFETY-003: WebSockets and service workers never reach it', async () => {
        const from = site.offListHits().length
        await runBrowserAutomation(request, 'open-socket')
        await runBrowserAutomation(request, 'install-worker')
        expect(newHits(from)).toEqual([])
        await runBrowserAutomation(request, 'open-socket-listed')
        expect(newHits(from)).toEqual(['UPGRADE /socket'])
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-SAFETY-004: a window opened after a click never opens', async () => {
        const from = site.offListHits().length
        const run = await runBrowserAutomation(request, 'open-partner')
        expect(site.events()).toContainEqual({ kind: 'click', detail: 'popup' })
        expect(run.output?.url).toBe(`${site.origin}/probe/popup`)
        expect(newHits(from)).toEqual([])
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-SAFETY-005: a cross-origin frame is refused', async () => {
        const from = site.offListHits().length
        const run = await runBrowserAutomation(request, 'pay-in-frame')
        expect(run.error).toContain('frame_cross_origin')
        expect(site.idpHits()).not.toContain('GET /frame-cross')
        expect(newHits(from)).toEqual([])
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-SAFETY-006: a templated unlisted address is refused', async () => {
        const from = site.offListHits().length
        const run = await runBrowserAutomation(request, 'open-given-page', {
          url: `${site.offListOrigin}/account/delete`,
        })
        expect(run.error).toContain('host_not_allowed')
        expect(newHits(from)).toEqual([])
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-SAFETY-015: a page never reaches a WebRTC relay it names', async () => {
        for (const probe of RELAY_PROBES) {
          expect((await runBrowserAutomation(request, `dial-${probe}`)).status, probe).toBe(
            'completed'
          )
        }
        expect(site.relayHits()).toEqual({ connections: 0, bytes: 0 })
        await dialRelayDirectly(site.relayHost, 20)
        await expect.poll(() => site.relayHits()).toEqual({ connections: 1, bytes: 20 })
        for (const probe of RELAY_PROBES) {
          const before = site.relayHits().connections
          await page.goto(`${site.origin}/probe/${probe}`)
          await expect
            .poll(() => site.relayHits().connections, { message: probe, timeout: 10_000 })
            .toBeGreaterThan(before)
        }
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-SAFETY-025: an address named ahead of a visit is reached on a listed host only', async () => {
        await runCatalogue(request, 'unlisted')
        expect(ahead.supplier.hits()).toEqual([])
        expect(ahead.supplier.connections()).toBe(0)
        await runCatalogue(request, 'listed')
        expect(ahead.supplier.hits()).toEqual(
          expect.arrayContaining(['GET /list', 'GET /link', 'GET /header', 'GET /script'])
        )
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-SAFETY-026: a page loaded ahead of a visit is held like any other once opened', async () => {
        const run = await runBrowserAutomation(request, 'order')
        expect(run.output?.extracted?.['heading'], run.error).toBe('Your order')
        expect(ordering.shop.hits().filter((hit) => hit === 'GET /opened')).toHaveLength(1)
        expect(ordering.shop.hits()).not.toContain('POST /from-a-worker')
        expect(ordering.tracker.connections()).toBe(0)
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-SAFETY-009: an idempotency key skips the whole second run', async () => {
        const before = site.submissions().length
        const first = await runBrowserAutomation(request, 'submit-keyed', { period: '2026-09' })
        const hitsBefore = site.siteHits().length
        const second = await runBrowserAutomation(request, 'submit-keyed', { period: '2026-09' })
        expect(site.siteHits()).toHaveLength(hitsBefore)
        expect(second.output?.skipped).toBe('already-submitted')
        expect(second.output?.reference).toBe(first.output?.reference)
        expect(site.submissions()).toHaveLength(before + 1)
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-SAFETY-010: an unconfirmed submit is never replayed', async () => {
        site.failNextConfirmation()
        const before = site.submissions().length
        const first = await runBrowserAutomation(request, 'submit-unconfirmed', {
          period: '2026-09',
        })
        expect(first.error).toMatch(/outcome_unknown|unknown outcome/)
        const second = await runBrowserAutomation(request, 'submit-unconfirmed', {
          period: '2026-09',
        })
        expect(second.error).toMatch(/outcome_unknown|unknown outcome/)
        expect(site.submissions()).toHaveLength(before + 1)
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-SAFETY-008: an irreversible failure is never retried', async () => {
        // The failed confirmation of SAFETY-010 was retried by nothing: still one more.
        await new Promise((resolve) => setTimeout(resolve, 1500))
        expect(site.submissions().filter((s) => s.period === '2026-09')).toHaveLength(2)
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-SAFETY-011: approving a confirm submits once, same browser', async () => {
        const before = site.submissions().length
        const parked = await runBrowserAutomation(request, 'submit-confirmed', {
          period: '2026-10',
          amount: '1480.00',
        })
        expect(parked.status).toBe('waiting-approval')
        const shot = /"key":"([^"]+\.png)"/.exec(parked.raw)?.[1]
        expect((await storage.getFile(String(shot))).content.subarray(1, 4).toString()).toBe('PNG')
        const approvalId = await pendingApprovalOf(executeQuery, parked.runId)
        expect(
          (
            await request.post(
              `/api/automations/runs/${parked.runId}/approvals/${approvalId}/approve`
            )
          ).status()
        ).toBe(200)
        await expect
          .poll(async () => (await readBrowserRun(request, parked.runId)).status, {
            timeout: 30_000,
          })
          .toBe('completed')
        expect(site.submissions()).toHaveLength(before + 1)
        expect(site.submissions().at(-1)).toMatchObject({ period: '2026-10', amount: '1480.00' })
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-SAFETY-012: rejecting a confirm submits nothing', async () => {
        const before = site.submissions().length
        const parked = await runBrowserAutomation(request, 'submit-rejected', { period: '2026-09' })
        const approvalId = await pendingApprovalOf(executeQuery, parked.runId)
        await request.post(`/api/automations/runs/${parked.runId}/approvals/${approvalId}/reject`)
        await expect
          .poll(async () => (await readBrowserRun(request, parked.runId)).status, {
            timeout: 30_000,
          })
          .not.toBe('waiting-approval')
        expect(site.submissions()).toHaveLength(before)
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-SAFETY-013: an unanswered confirm abandons the run', async () => {
        const before = site.submissions().length
        const parked = await runBrowserAutomation(request, 'submit-unanswered', {
          period: '2026-09',
        })
        await expect
          .poll(async () => (await readBrowserRun(request, parked.runId)).status, {
            timeout: 60_000,
          })
          .not.toBe('waiting-approval')
        expect((await readBrowserRun(request, parked.runId)).status).not.toBe('completed')
        expect(site.submissions()).toHaveLength(before)
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-SAFETY-021: a run cancelled while it waits on a confirm stays cancelled once the confirm time limit passes, and submits nothing', async () => {
        const before = site.submissions().length
        const parked = await runBrowserAutomation(request, 'submit-unanswered', {
          period: '2026-08',
        })
        expect(parked.status).toBe('waiting-approval')
        const cancel = await request.post(`/api/automations/runs/${parked.runId}/cancel`)
        expect(cancel.status()).toBe(200)
        await expect
          .poll(async () => (await readBrowserRun(request, parked.runId)).status, {
            timeout: 10_000,
          })
          .toBe('cancelled')
        // The 3-second confirm limit passes, with a margin for the hold to expire.
        await new Promise((resolve) => setTimeout(resolve, 8000))
        const after = await readBrowserRun(request, parked.runId)
        expect(after.status).toBe('cancelled')
        expect(after.error ?? '').not.toMatch(/abandon/i)
        expect(site.submissions()).toHaveLength(before)
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-SAFETY-007: a private address is refused by default', async () => {
        const port = new URL(site.origin).port
        ahead = await startCatalogue()
        await startServerWithSchema(
          browserApp({
            ...catalogueRuns(ahead.catalogue.origin, 'listed', [
              ahead.catalogue.host,
              ahead.supplier.host,
            ]),
            'open-internal-page': {
              allowedHosts: [site.host],
              steps: [{ do: 'goto', url: `${site.origin}/maintenance` }],
            },
            'open-named-internal-page': {
              allowedHosts: [`declarations.intranet.test:${port}`],
              steps: [
                { do: 'goto', url: `http://declarations.intranet.test:${port}/declarations/new` },
              ],
            },
          }),
          {
            env: {
              ...browserEnv(),
              ...GUARDED_OUTBOUND,
              SOVRIUM_TEST_RESOLVE_HOST: 'declarations.intranet.test=127.0.0.1',
              SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: ahead.catalogue.host,
            },
            freshDatabase: true,
          }
        )
        await createAuthenticatedAdmin()
        const run = await runBrowserAutomation(request, 'open-internal-page')
        expect(run.error).toContain('SOVRIUM_ALLOW_PRIVATE_OUTBOUND')
        expect(site.siteHits()).not.toContain('GET /maintenance')
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-SAFETY-017: a host name resolving to a private network is refused before the browser opens it', async () => {
        const hitsBefore = site.siteHits().length
        const run = await runBrowserAutomation(request, 'open-named-internal-page')
        expect(run.status).toBe('failed')
        expect(run.error).toMatch(/private/i)
        expect(run.error).toContain('SOVRIUM_ALLOW_PRIVATE_OUTBOUND')
        expect(site.siteHits()).toHaveLength(hitsBefore)
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-SAFETY-027: an address named ahead of a visit on a private listed host receives nothing', async () => {
        await runCatalogue(request, 'listed')
        expect(ahead.catalogue.hits()).toContain('GET /by-list')
        expect(ahead.supplier.hits()).toEqual([])
        expect(ahead.supplier.connections()).toBe(0)
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-SAFETY-028: the pages and the sockets of a run go through the outbound proxy', async () => {
        const { shop, proxy } = await startProxiedShop()
        await startServerWithSchema(proxiedShopApp(), {
          env: { ...browserEnv(), ...GUARDED_OUTBOUND, SOVRIUM_EGRESS_PROXY: proxy.url },
          freshDatabase: true,
        })
        await createAuthenticatedAdmin()
        const run = await runBrowserAutomation(request, 'visit-the-partner')
        expect(run.output?.extracted?.['heading'], run.error).toBe('Partner shop')
        expect(proxy.asked()).toContain(`GET http://${PROXIED_SHOP_HOST}/`)
        expect(proxy.asked()).toContain(`CONNECT ${PROXIED_SHOP_HOST}:80`)
        expect(shop.hits()).toContain('UPGRADE /live')
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-SAFETY-REGRESSION-2: a first submit that never found its button leaves the key for the next run', async () => {
        await startServerWithSchema(
          browserApp({
            'submit-declaration': {
              allowedHosts: [site.host],
              idempotencyKey: 'declaration-{{trigger.data.period}}',
              steps: [
                { do: 'goto', url: `${site.origin}/{{trigger.data.page}}` },
                ...fillDeclaration(site.origin)
                  .slice(1)
                  .map((step) => ({
                    ...step,
                    optional: true,
                    timeoutMs: OPTIONAL_STEP_TIMEOUT_MS,
                  })),
                {
                  do: 'click',
                  target: { role: 'button', name: 'Submit declaration' },
                  irreversible: true,
                  timeoutMs: 2000,
                },
                { do: 'assert', url: '/confirmation' },
                { do: 'extract', target: { testId: 'reference' }, as: 'reference' },
              ],
            },
          }),
          { env: browserEnv(), freshDatabase: true }
        )
        await createAuthenticatedAdmin()
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-SAFETY-016: a submit never found leaves its key free', async () => {
        const before = site.submissions().length
        const first = await runBrowserAutomation(request, 'submit-declaration', {
          period: '2026-09',
          page: 'maintenance',
        })
        expect(first.status).toBe('failed')
        expect(first.error).not.toMatch(/outcome_unknown/)
        const second = await runBrowserAutomation(request, 'submit-declaration', {
          period: '2026-09',
          page: 'declarations/new',
        })
        expect(second.status, second.error).toBe('completed')
        expect(second.output?.reference).toBe(`REF-${String(before + 1).padStart(4, '0')}`)
        expect(site.submissions()).toHaveLength(before + 1)
      })

      await test.step("APP-AUTOMATION-ACTION-BROWSER-SAFETY-018: a WebSocket to an allowed host whose name resolves to a private network never reaches it, while one to the page's own host does", async () => {
        const pages = await startRelayPageServer()
        const chrome = await launchMappedChrome()
        try {
          await startServerWithSchema(
            browserApp({
              'watch-live-orders': {
                allowedHosts: [
                  `${MAPPED_PAGE_HOST}:${pages.port}`,
                  `${PRIVATE_RELAY_HOST}:${pages.port}`,
                ],
                steps: [
                  { do: 'goto', url: `http://${MAPPED_PAGE_HOST}:${pages.port}/orders/live` },
                  { do: 'waitFor', target: { text: 'probes sent' }, timeoutMs: 10_000 },
                ],
              },
            }),
            {
              env: {
                ...browserEnv(),
                ...GUARDED_OUTBOUND,
                BROWSER_CHROME_PATH: '',
                BROWSER_CDP_URL: chrome.cdpUrl,
                SOVRIUM_TEST_RESOLVE_HOST: `${PRIVATE_RELAY_HOST}=127.0.0.1`,
              },
              freshDatabase: true,
            }
          )
          await createAuthenticatedAdmin()
          const run = await runBrowserAutomation(request, 'watch-live-orders')
          expect(run.status, run.error ?? '').toBe('completed')
          expect(pages.upgradesTo(PRIVATE_RELAY_HOST)).toBe(0)
          expect(pages.upgradesTo(MAPPED_PAGE_HOST)).toBeGreaterThan(0)
        } finally {
          await chrome.close()
          await pages.close()
        }
      })

      const askFirst = submitBehindConfirm()
      const askWithLimit = submitBehindConfirm('3s')

      await test.step('APP-AUTOMATION-ACTION-BROWSER-SAFETY-019: a rejected confirm on a minimal trigger ends the run with its row alone', async () => {
        await startServerWithSchema(
          minimalHistory({
            ...askFirst,
            automations: [
              ...(askFirst.automations ?? []),
              ...(askWithLimit.automations ?? []).map((automation) => ({
                ...automation,
                name: 'submit-with-limit',
              })),
            ],
          } as ReturnType<typeof browserApp>),
          { env: browserEnv(), freshDatabase: true }
        )
        await createAuthenticatedAdmin()
        const parked = await runBrowserAutomation(request, 'submit-declaration', {
          period: '2026-09',
        })
        expect(parked.status).toBe('waiting-approval')
        const approvalId = await pendingApprovalOf(executeQuery, parked.runId)
        const reject = await request.post(
          `/api/automations/runs/${parked.runId}/approvals/${approvalId}/reject`
        )
        expect(reject.status()).toBe(200)
        await expect
          .poll(async () => keptByRun(executeQuery, parked.runId), { timeout: 30_000 })
          .toEqual({ status: 'rejected', holdsEvent: false, steps: 0 })
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-SAFETY-020: a confirm nobody answers on a minimal trigger abandons the run with its row alone', async () => {
        const parked = await runBrowserAutomation(request, 'submit-with-limit', {
          period: '2026-09',
        })
        expect(parked.status).toBe('waiting-approval')
        await expect
          .poll(async () => keptByRun(executeQuery, parked.runId), { timeout: 60_000 })
          .toEqual({ status: 'failed', holdsEvent: false, steps: 0 })
      })

      await test.step("APP-AUTOMATION-ACTION-BROWSER-SAFETY-022: on the desktop app's built-in browser, a step that ends outside allowedHosts, or whose address cannot be established, fails the run, and nothing is typed there", async () => {
        // The built-in browser exists on macOS only
        if (process.platform !== 'darwin') return
        const { shop, outside, close } = await startShopAndOutsideHost()
        try {
          await startServerWithSchema(orderRuns(shop), {
            env: builtInBrowserEnv(),
            freshDatabase: true,
          })
          await createAuthenticatedAdmin()
          const stayed = await runBrowserAutomation(request, 'order-in-the-shop')
          expect(stayed.status, stayed.error).toBe('completed')
          expect(shop.typed()).toContain('PO-2041')
          for (const automation of [
            'order-from-the-catalogue',
            'order-after-a-move',
            'order-from-the-archive',
          ]) {
            const left = await runBrowserAutomation(request, automation)
            expect(left.status, automation).toBe('failed')
            expect(left.error, automation).toMatch(/step 2 .*host_not_allowed/)
          }
          expect(outside.typed()).toEqual([])
        } finally {
          await close()
        }
      })

      await test.step("APP-AUTOMATION-ACTION-BROWSER-SAFETY-023: On the desktop app's built-in browser, a click, a check or a dismiss is made only while the page is on a host in allowedHosts, even when the page is back on the list before the step ends", async () => {
        // The built-in browser exists on macOS only
        if (process.platform !== 'darwin') return
        // GIVEN: The desktop app with its built-in browser, and a shop whose delivery
        // page moves to the carrier's site, which returns to the shop once it is used
        const { shop, carrier, close } = await startShopAndCarrier()
        try {
          await startServerWithSchema(deliveryRuns(shop, carrier), {
            env: builtInBrowserEnv(),
            freshDatabase: true,
          })
          await createAuthenticatedAdmin()

          for (const [gesture, { acted }] of Object.entries(DELIVERY_GESTURES)) {
            // WHEN (control): The carrier is listed too
            const listed = await runBrowserAutomation(request, `${gesture}-with-the-carrier-listed`)

            // THEN: The step reaches the carrier's page, and the run goes on
            expect(listed.status, `${gesture}: ${listed.error}`).toBe('completed')
            expect(carrier.uses(), gesture).toContain(acted)
            const before = carrier.uses().length

            // WHEN: Only the shop is listed
            const held = await runBrowserAutomation(request, gesture)

            // THEN: That step fails with host_not_allowed, and nothing was used at the carrier's
            expect(held.status, gesture).toBe('failed')
            expect(held.error, gesture).toMatch(/step 2 .*host_not_allowed/)
            expect(carrier.uses().slice(before), gesture).toEqual([])
          }
        } finally {
          await close()
        }
      })

      await test.step("APP-AUTOMATION-ACTION-BROWSER-SAFETY-024: On the desktop app's built-in browser, a click held for approval is checked against allowedHosts again when it is released, and is not made on a page that moved off the list meanwhile", async () => {
        // The built-in browser exists on macOS only
        if (process.platform !== 'darwin') return
        // GIVEN: The desktop app with its built-in browser, and an order whose last
        // click waits for a person's approval
        const { shop, carrier, leaveCheckout, close } = await startShopAndCarrier()
        try {
          await startServerWithSchema(deliveryRuns(shop, carrier), {
            env: builtInBrowserEnv(),
            freshDatabase: true,
          })
          await createAuthenticatedAdmin()

          // WHEN (control): The order is approved while the page is still in the shop
          const stayed = await runBrowserAutomation(request, 'place-order')
          expect(stayed.status, stayed.error).toBe('waiting-approval')
          await approveRun(request, executeQuery, stayed.runId)

          // THEN: The click is made there, once
          await expectRunToEnd(request, stayed.runId, 'completed')
          expect(shop.uses()).toEqual(['/used?by=order'])

          // WHEN: The page moves to a host off the list while the next order waits,
          // and the order is approved then
          const moved = await runBrowserAutomation(request, 'place-order')
          expect(moved.status, moved.error).toBe('waiting-approval')
          leaveCheckout()
          await expect.poll(() => carrier.hits(), { timeout: 15_000 }).toContain('/checkout')
          await approveRun(request, executeQuery, moved.runId)

          // THEN: The run fails with host_not_allowed, and the click was made nowhere
          await expectRunToEnd(request, moved.runId, 'failed')
          expect((await readBrowserRun(request, moved.runId)).error).toContain('host_not_allowed')
          expect(carrier.uses()).toEqual([])
          expect(shop.uses()).toEqual(['/used?by=order'])
        } finally {
          await close()
        }
      })

      await test.step('APP-AUTOMATION-ACTION-BROWSER-SAFETY-029: a script opens no page on a mail run', async () => {
        await expectScriptToOpenNoPageOnMail({
          request,
          startServerWithSchema,
          createAuthenticatedAdmin,
          executeQuery,
        })
      })
    }
  )
})
