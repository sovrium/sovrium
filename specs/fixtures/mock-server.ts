/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { listenOnLoopback } from './mock-readiness'

/**
 * Mock Server for E2E Testing
 *
 * In-process HTTP server that impersonates an OAuth2 provider AND a generic
 * HTTP API server (replacing third-party services like httpbin.org,
 * httpstat.us, jsonplaceholder.typicode.com). Lets specs assert real
 * behavior on the wire instead of just dispatcher routing + response shapes.
 *
 * Capabilities:
 *  - `/authorize` — returns a 302 redirect carrying `code` and `state`
 *    parameters back to the configured `redirect_uri`.
 *  - `/token` — handles BOTH `grant_type=authorization_code` and
 *    `grant_type=refresh_token` POSTs.
 *  - `/api/*` — generic HTTP target for HTTP-action specs and connection
 *    auth-injection specs. Echoes a 200 OK with `{ ok: true, path }` for any
 *    method, or a seeded response if `seedResponse()` was called.
 *  - `/api-status/{code}/...` — returns the requested HTTP status with an
 *    empty body. Replaces httpstat.us.
 *  - `/file/{name}` — returns a deterministic 1×1 PNG (or seeded bytes via
 *    `seedFile()`). Replaces external image URLs in upload-action specs.
 *
 * Each test gets isolation via path prefixes (mirrors the webhook fixture
 * pattern). Every endpoint is mounted at `/{testId}/...` so concurrent
 * workers never collide.
 */
export class MockServer {
  private readonly explicitPort: number | undefined
  /** Unique test ID for path isolation (matches request patterns per test) */
  readonly testId: string

  constructor(options?: { port?: number; testId?: string }) {
    this.explicitPort = options?.port
    this.testId = options?.testId ?? generateMockServerTestId()
  }

  /**
   * Resolved each time an address is needed, never in the constructor: a spec may
   * build the helper at module scope, and `playwright test --list` loads the
   * file without running the global setup that exports the port.
   */
  private get port(): number {
    return this.explicitPort ?? resolveMockServerPort()
  }

  private get baseUrl(): string {
    return `http://127.0.0.1:${this.port}`
  }

  // ── OAuth endpoints ─────────────────────────────────────────────────────

  /**
   * Authorization endpoint URL. Use this as the connection's
   * `authorizationUrl` prop. The mock 302-redirects back to `redirect_uri`
   * with `?code=test-auth-code&state=...`.
   */
  getAuthorizationUrl(): string {
    return `${this.baseUrl}/${this.testId}/authorize`
  }

  /**
   * Token endpoint URL. Use this as the connection's `tokenUrl` prop.
   * Handles `grant_type=authorization_code` and `grant_type=refresh_token`.
   */
  getTokenUrl(): string {
    return `${this.baseUrl}/${this.testId}/token`
  }

  // ── Generic HTTP endpoints ──────────────────────────────────────────────

  /**
   * Generic API endpoint URL. Replaces `httpbin.org/{anything}` and friends.
   * Every inbound request is recorded; specs assert via `getApiRequests()`.
   *
   * Default behavior: echoes a 200 OK with `{ ok: true, path }` for any
   * method. Override per-path with `seedResponse(path, body, statusCode?)`.
   *
   * @param subpath - Optional path segment, e.g. 'post' or 'posts/1'.
   */
  getApiUrl(subpath = 'data'): string {
    return `${this.baseUrl}/${this.testId}/api/${subpath}`
  }

  /**
   * Status-injection endpoint URL. Replaces `httpstat.us/{code}`.
   * Returns the requested HTTP status with `{ status: <code> }` body.
   *
   * @param statusCode - HTTP status to return (e.g., 500, 503, 429).
   * @param subpath - Optional sub-path for distinguishing multiple status
   *   endpoints in the same test (e.g., 'flaky-endpoint').
   */
  getApiStatusUrl(statusCode: number, subpath = ''): string {
    const tail = subpath ? `/${subpath}` : ''
    return `${this.baseUrl}/${this.testId}/api-status/${statusCode}${tail}`
  }

  /**
   * Static file endpoint URL. Replaces external image URLs (e.g.
   * `https://example.com/image.png`) in upload-action specs.
   *
   * Default: returns a deterministic 67-byte 1×1 PNG with
   * `Content-Type: image/png` for any `.png` name. Override with `seedFile()`.
   */
  getFileUrl(name: string): string {
    return `${this.baseUrl}/${this.testId}/file/${name}`
  }

  // ── Recorded requests ───────────────────────────────────────────────────

  /**
   * Get all `/authorize` requests recorded for this test.
   */
  async getAuthorizeRequests(): Promise<readonly MockAuthorizeRequest[]> {
    const res = await fetch(`${this.baseUrl}/test/authorize/${this.testId}`)
    if (!res.ok) throw new Error(`Failed to get authorize requests: ${res.status}`)
    const data = (await res.json()) as { requests: MockAuthorizeRequest[] }
    return data.requests
  }

  /**
   * Get all `/token` requests recorded for this test. Each request has
   * its parsed form body so specs can assert `grant_type`,
   * `refresh_token`, `code_verifier`, etc. directly.
   */
  async getTokenRequests(): Promise<readonly MockTokenRequest[]> {
    const res = await fetch(`${this.baseUrl}/test/token/${this.testId}`)
    if (!res.ok) throw new Error(`Failed to get token requests: ${res.status}`)
    const data = (await res.json()) as { requests: MockTokenRequest[] }
    return data.requests
  }

  /**
   * Get all generic API requests recorded for this test (covers `/api/*`,
   * `/api-status/*`, and `/file/*` endpoints). Each request preserves the
   * inbound `Authorization` header (and any other headers).
   */
  async getApiRequests(): Promise<readonly MockApiRequest[]> {
    const res = await fetch(`${this.baseUrl}/test/api/${this.testId}`)
    if (!res.ok) throw new Error(`Failed to get API requests: ${res.status}`)
    const data = (await res.json()) as { requests: MockApiRequest[] }
    return data.requests
  }

  /**
   * Wait for a generic API request matching the optional predicate.
   */
  async waitForApiRequest(
    predicate?: (r: MockApiRequest) => boolean,
    options?: { timeout?: number; interval?: number }
  ): Promise<MockApiRequest> {
    const timeout = options?.timeout ?? (process.env.CI ? 15_000 : 5000)
    const interval = options?.interval ?? 100
    const startTime = Date.now()

    while (Date.now() - startTime < timeout) {
      const requests = await this.getApiRequests()
      const match = predicate ? requests.find(predicate) : requests[requests.length - 1]
      if (match) return match
      await new Promise((resolve) => setTimeout(resolve, interval))
    }

    throw new Error(`API request not received within ${timeout}ms (testId: ${this.testId})`)
  }

  /**
   * Wait for a `/token` request matching the optional predicate.
   */
  async waitForTokenRequest(
    predicate?: (r: MockTokenRequest) => boolean,
    options?: { timeout?: number; interval?: number }
  ): Promise<MockTokenRequest> {
    const timeout = options?.timeout ?? (process.env.CI ? 15_000 : 5000)
    const interval = options?.interval ?? 100
    const startTime = Date.now()

    while (Date.now() - startTime < timeout) {
      const requests = await this.getTokenRequests()
      const match = predicate ? requests.find(predicate) : requests[requests.length - 1]
      if (match) return match
      await new Promise((resolve) => setTimeout(resolve, interval))
    }

    throw new Error(`Token request not received within ${timeout}ms (testId: ${this.testId})`)
  }

  // ── Test-state seeding ──────────────────────────────────────────────────

  /**
   * Seed a failure response for the next `/token` request matching the
   * given grant_type. Use to exercise the "refresh failed → mark
   * disconnected" pathway.
   */
  async seedTokenFailure(
    grantType: 'refresh_token' | 'authorization_code' | 'client_credentials' | 'fb_exchange_token',
    statusCode: number
  ): Promise<void> {
    const res = await fetch(`${this.baseUrl}/test/seed-failure/${this.testId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ grantType, statusCode }),
    })
    if (!res.ok) throw new Error(`Failed to seed token failure: ${res.status}`)
  }

  /**
   * Add fields to every successful `/token` response for this test — the
   * provider-specific extras some token endpoints return beside the token
   * (Salesforce's `instance_url`, for instance).
   */
  async seedTokenResponseFields(fields: Readonly<Record<string, string>>): Promise<void> {
    const res = await fetch(`${this.baseUrl}/test/seed-token-fields/${this.testId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields }),
    })
    if (!res.ok) throw new Error(`Failed to seed token response fields: ${res.status}`)
  }

  /**
   * Shape the lifetime of every successful `/token` response for this test:
   * `expiresIn` replaces the default 3600 seconds, and `refreshToken: false`
   * leaves `refresh_token` out entirely — how LinkedIn and Meta answer, with a
   * long-lived access token and nothing to renew it with.
   */
  async seedTokenLifetime(lifetime: {
    readonly expiresIn?: number
    readonly refreshToken?: boolean
  }): Promise<void> {
    const res = await fetch(`${this.baseUrl}/test/seed-token-lifetime/${this.testId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(lifetime),
    })
    if (!res.ok) throw new Error(`Failed to seed token lifetime: ${res.status}`)
  }

  /**
   * Seed a custom JSON response for a specific `/api/*` subpath. Persists
   * for the lifetime of the test (until `clear()`). Replaces fixed-shape
   * external services like `jsonplaceholder.typicode.com/posts/1`.
   *
   * @param path - The subpath after `/{testId}/api/` (e.g., 'posts/1').
   * @param body - The JSON body to return.
   * @param statusCode - HTTP status (default 200).
   * @param options.delayMs - Hold the response open this long before replying.
   *   Lets a spec exercise a caller's timeout budget without reaching a real
   *   slow host. Keep it modest — the delay is real wall-clock time in an
   *   in-process server shared by every worker.
   * @param options.query - Answer only requests whose query string CONTAINS
   *   these pairs (other pairs are ignored). The most specific match wins, and
   *   a query seed beats the plain one for the same path. This is what lets a
   *   spec seed page 1 and page 2 of a paginated endpoint separately.
   * @param options.headers - Response headers to send with the seeded body
   *   (e.g. `Retry-After`, or a `Link` header for link pagination).
   * @param options.once - Serve this response to ONE matching request, then
   *   fall through to the next seed (or the echo). Seeds marked `once` for the
   *   same match are served in the order they were seeded — a 429 followed by
   *   a 200 is two `once` seeds, or one `once` seed over a plain one.
   *
   * @example
   * ```ts
   * await mockServer.seedResponse('posts/1', { id: 1, title: 'mock', body: 'mock', userId: 1 })
   * // Now GET mockServer.getApiUrl('posts/1') returns the seeded shape.
   *
   * await mockServer.seedResponse('slow', { ok: true }, 200, { delayMs: 3000 })
   * // GET mockServer.getApiUrl('slow') takes ~3s to answer.
   * ```
   */
  async seedResponse(
    path: string,
    body: unknown,
    statusCode = 200,
    options?: {
      delayMs?: number
      query?: Readonly<Record<string, string>>
      headers?: Readonly<Record<string, string>>
      once?: boolean
    }
  ): Promise<void> {
    const res = await fetch(`${this.baseUrl}/test/seed-response/${this.testId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        path,
        body,
        statusCode,
        delayMs: options?.delayMs ?? 0,
        query: options?.query ?? {},
        headers: options?.headers ?? {},
        once: options?.once ?? false,
      }),
    })
    if (!res.ok) throw new Error(`Failed to seed response: ${res.status}`)
  }

  /**
   * Seed a custom file payload for a `/file/{name}` request. Use when the
   * default 1×1 PNG isn't sufficient (e.g., to exercise larger uploads or
   * non-PNG content types).
   */
  async seedFile(name: string, bytes: Uint8Array, contentType: string): Promise<void> {
    const res = await fetch(`${this.baseUrl}/test/seed-file/${this.testId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name,
        contentType,
        base64: Buffer.from(bytes).toString('base64'),
      }),
    })
    if (!res.ok) throw new Error(`Failed to seed file: ${res.status}`)
  }

  /**
   * Clear all recorded requests and seeded behaviors for this test.
   */
  async clear(): Promise<void> {
    const res = await fetch(`${this.baseUrl}/test/clear/${this.testId}`, { method: 'POST' })
    if (!res.ok) throw new Error(`Failed to clear mock server state: ${res.status}`)
  }
}

// ============================================================================
// Types
// ============================================================================

export interface MockAuthorizeRequest {
  readonly timestamp: string
  readonly query: Readonly<Record<string, string>>
  readonly headers: Readonly<Record<string, string>>
}

export interface MockTokenRequest {
  readonly timestamp: string
  /** `POST` for every grant, `GET` for Meta's `fb_exchange_token`. */
  readonly method: string
  readonly headers: Readonly<Record<string, string>>
  /** Parsed form body (application/x-www-form-urlencoded) or JSON body. */
  readonly body: Readonly<Record<string, string>>
  readonly rawBody: string
  /** Convenience: body.grant_type ('authorization_code', 'refresh_token', 'client_credentials' or 'fb_exchange_token'). */
  readonly grantType: string
}

export interface MockApiRequest {
  readonly timestamp: string
  readonly method: string
  readonly path: string
  /**
   * The query string as received, undecoded (`?a=1&b=2`, or `''`). Kept raw on
   * purpose: a spec asserting how a caller ENCODED a value needs the bytes on
   * the wire, not a parsed map that has already decoded them.
   */
  readonly search: string
  readonly headers: Readonly<Record<string, string>>
  readonly body: unknown
  readonly rawBody: string
}

// ============================================================================
// Helpers
// ============================================================================

export function generateMockServerTestId(): string {
  const timestamp = Date.now().toString(36)
  const random = Math.random().toString(36).substring(2, 8)
  return `ms${timestamp}${random}`
}

/**
 * Resolve the port a `MockServer` client should target.
 *
 * Local runs: `global-setup.ts` starts the server and sets `MOCK_SERVER_PORT`;
 * if it's somehow unset we fall back to the historical default (4300).
 *
 * CI runs: the same, on a free port. If the variable is missing under CI the setup did
 * not run, so fail loudly here instead of silently aiming at 4300 — nothing listens
 * there in shared-container mode, which would surface as a confusing HTTP 500 from
 * automation HTTP-action specs.
 */
function resolveMockServerPort(): number {
  const fromEnv = process.env.MOCK_SERVER_PORT
  if (fromEnv) return parseInt(fromEnv, 10)
  if (process.env.CI) {
    throw new Error(
      'MOCK_SERVER_PORT is not set — specs/global-setup.ts starts the server and exports it, so the setup did not run.'
    )
  }
  return 4300
}

// ============================================================================
// Global mock server lifecycle (called from global-setup.ts)
// ============================================================================

interface SeededResponse {
  body: unknown
  statusCode: number
  /** Wall-clock delay applied before the response is written (0 = immediate). */
  delayMs: number
  /** Query pairs a request must carry to match (empty = any query). */
  query: Record<string, string>
  /** Extra response headers. */
  headers: Record<string, string>
  /** Serve to one matching request, then drop. */
  once: boolean
}

interface SeededFile {
  bytes: Buffer
  contentType: string
}

interface TestState {
  authorizeRequests: MockAuthorizeRequest[]
  tokenRequests: MockTokenRequest[]
  apiRequests: MockApiRequest[]
  seededFailures: Map<string, number> // grantType → statusCode
  /** Extra fields merged into every successful token response. */
  tokenFields: Record<string, string>
  tokenLifetime: { expiresIn?: number; refreshToken?: boolean }
  seededResponses: Map<string, SeededResponse> // path → response
  /** Query-scoped and `once` seeds, in seeding order. */
  seededMatchers: Array<{ path: string; response: SeededResponse }>
  seededFiles: Map<string, SeededFile> // name → file
}

const stateStore = new Map<string, TestState>()

/**
 * The seed answering one `/api/*` request: the most specific query-scoped or
 * `once` seed whose pairs the request carries (a `once` seed is consumed),
 * else the plain seed for the path.
 */
const matchSeed = (
  state: TestState,
  subpath: string,
  params: URLSearchParams
): SeededResponse | undefined => {
  const candidates = state.seededMatchers
    .map((entry, index) => ({ entry, index }))
    .filter(
      ({ entry }) =>
        entry.path === subpath &&
        Object.entries(entry.response.query).every(([key, value]) => params.get(key) === value)
    )
  const best = candidates.reduce<(typeof candidates)[number] | undefined>(
    (winner, candidate) =>
      winner === undefined ||
      Object.keys(candidate.entry.response.query).length >
        Object.keys(winner.entry.response.query).length
        ? candidate
        : winner,
    undefined
  )
  if (best !== undefined) {
    if (best.entry.response.once) state.seededMatchers.splice(best.index, 1)
    return best.entry.response
  }
  return state.seededResponses.get(subpath)
}

const getOrCreateState = (testId: string): TestState => {
  let state = stateStore.get(testId)
  if (!state) {
    state = {
      authorizeRequests: [],
      tokenRequests: [],
      apiRequests: [],
      seededFailures: new Map(),
      tokenFields: {},
      tokenLifetime: {},
      seededResponses: new Map(),
      seededMatchers: [],
      seededFiles: new Map(),
    }
    stateStore.set(testId, state)
  }
  return state
}

let mockServer: { port: number; stop: () => void } | null = null

/**
 * Threshold above which a request gets a SLOW log line. Used to surface
 * in-process mock-server contention that could exceed the
 * `HTTP_REQUEST_TIMEOUT_MS` budget for the calling automation action.
 * Output goes to console.error so it lands in Playwright's
 * server-1-logs.txt attachment (see `specs/fixtures.ts` server log capture).
 */
const SLOW_REQUEST_THRESHOLD_MS = 1000

/**
 * Path regex matching the request endpoints the slow/exception
 * instrumentation watches (`/{testId}/api/*`, `/{testId}/api-status/*`,
 * `/{testId}/file/*`). Test-control endpoints (`/test/*`) and OAuth
 * endpoints (`/{testId}/authorize`, `/{testId}/token`) are excluded —
 * their slowness/failure modes are unrelated to the http-action specs.
 */
const isInstrumentedPath = (p: string): boolean => /^\/[^/]+\/(api|api-status|file)(\/|$)/.test(p)

/**
 * Build a deterministic JWT-shaped access token. We don't sign it — the
 * production code under test does NOT verify the token, it just stores and
 * re-injects it. The shape `header.payload.signature` is what the
 * encrypt-at-rest assertions look for via
 * `expect(decrypted).toMatch(/^eyJ/)`.
 */
const buildJwt = (claims: Record<string, unknown>): string => {
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url')
  const signature = Buffer.from(`mock-${Math.random().toString(36).slice(2)}`).toString('base64url')
  return `${header}.${payload}.${signature}`
}

/**
 * Default 1×1 transparent PNG bytes (67 bytes, deterministic).
 * Returned by `/file/*.png` when no override is seeded via `seedFile()`.
 */
const DEFAULT_PNG_1x1 = Buffer.from([
  0x89,
  0x50,
  0x4e,
  0x47,
  0x0d,
  0x0a,
  0x1a,
  0x0a, // PNG signature
  0x00,
  0x00,
  0x00,
  0x0d,
  0x49,
  0x48,
  0x44,
  0x52, // IHDR length + "IHDR"
  0x00,
  0x00,
  0x00,
  0x01,
  0x00,
  0x00,
  0x00,
  0x01, // 1x1 dimensions
  0x08,
  0x06,
  0x00,
  0x00,
  0x00,
  0x1f,
  0x15,
  0xc4,
  0x89, // bit depth/color/filter + IHDR CRC
  0x00,
  0x00,
  0x00,
  0x0d,
  0x49,
  0x44,
  0x41,
  0x54, // IDAT length + "IDAT"
  0x78,
  0xda,
  0x63,
  0xfc,
  0xff,
  0xff,
  0x3f,
  0x03,
  0x00,
  0x05,
  0x00,
  0x01, // pixel data
  0x5b,
  0xb1,
  0xfb,
  0x78, // IDAT CRC
  0x00,
  0x00,
  0x00,
  0x00,
  0x49,
  0x45,
  0x4e,
  0x44,
  0xae,
  0x42,
  0x60,
  0x82, // IEND
])

/**
 * Start global mock server.
 *
 * @param port - TCP port. Pass `0` for an ephemeral OS-assigned port.
 *   Returns the actual port the server is listening on.
 */
export async function startGlobalMockServer(port: number = 4300): Promise<number> {
  if (mockServer) return mockServer.port

  const { createServer } = await import('node:http')

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host}`)
    const method = req.method ?? 'GET'
    const path = url.pathname
    const startedAt = Date.now()
    const instrumented = isInstrumentedPath(path)

    const sendJson = (data: unknown, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(data))
    }

    const sendRedirect = (location: string) => {
      res.writeHead(302, { Location: location })
      res.end()
    }

    if (instrumented) {
      res.once('finish', () => {
        const duration = Date.now() - startedAt
        if (duration > SLOW_REQUEST_THRESHOLD_MS) {
          console.error(
            `[mock-server] SLOW ${method} ${path} took ${String(duration)}ms (status ${String(res.statusCode)})`
          )
        }
      })
    }

    try {
      // ── Test control endpoints ────────────────────────────────────────────
      if (method === 'GET' && path.startsWith('/test/authorize/')) {
        const testId = path.replace('/test/authorize/', '')
        return sendJson({ requests: stateStore.get(testId)?.authorizeRequests ?? [] })
      }
      if (method === 'GET' && path.startsWith('/test/token/')) {
        const testId = path.replace('/test/token/', '')
        return sendJson({ requests: stateStore.get(testId)?.tokenRequests ?? [] })
      }
      if (method === 'GET' && path.startsWith('/test/api/')) {
        const testId = path.replace('/test/api/', '')
        return sendJson({ requests: stateStore.get(testId)?.apiRequests ?? [] })
      }
      if (method === 'POST' && path.startsWith('/test/seed-token-fields/')) {
        const testId = path.replace('/test/seed-token-fields/', '')
        const chunks: Buffer[] = []
        for await (const chunk of req) chunks.push(chunk as Buffer)
        const body = JSON.parse(Buffer.concat(chunks).toString('utf-8')) as {
          fields: Record<string, string>
        }
        getOrCreateState(testId).tokenFields = body.fields
        return sendJson({ ok: true })
      }
      if (method === 'POST' && path.startsWith('/test/seed-token-lifetime/')) {
        const testId = path.replace('/test/seed-token-lifetime/', '')
        const chunks: Buffer[] = []
        for await (const chunk of req) chunks.push(chunk as Buffer)
        getOrCreateState(testId).tokenLifetime = JSON.parse(
          Buffer.concat(chunks).toString('utf-8')
        ) as { expiresIn?: number; refreshToken?: boolean }
        return sendJson({ ok: true })
      }
      if (method === 'POST' && path.startsWith('/test/seed-failure/')) {
        const testId = path.replace('/test/seed-failure/', '')
        const chunks: Buffer[] = []
        for await (const chunk of req) chunks.push(chunk as Buffer)
        const body = JSON.parse(Buffer.concat(chunks).toString('utf-8')) as {
          grantType: string
          statusCode: number
        }
        const state = getOrCreateState(testId)
        state.seededFailures.set(body.grantType, body.statusCode)
        return sendJson({ ok: true })
      }
      if (method === 'POST' && path.startsWith('/test/seed-response/')) {
        const testId = path.replace('/test/seed-response/', '')
        const chunks: Buffer[] = []
        for await (const chunk of req) chunks.push(chunk as Buffer)
        const body = JSON.parse(Buffer.concat(chunks).toString('utf-8')) as {
          path: string
          body: unknown
          statusCode: number
          delayMs?: number
          query?: Record<string, string>
          headers?: Record<string, string>
          once?: boolean
        }
        const state = getOrCreateState(testId)
        const seeded: SeededResponse = {
          body: body.body,
          statusCode: body.statusCode,
          delayMs: body.delayMs ?? 0,
          query: body.query ?? {},
          headers: body.headers ?? {},
          once: body.once ?? false,
        }
        if (seeded.once || Object.keys(seeded.query).length > 0) {
          state.seededMatchers.push({ path: body.path, response: seeded })
        } else {
          state.seededResponses.set(body.path, seeded)
        }
        return sendJson({ ok: true })
      }
      if (method === 'POST' && path.startsWith('/test/seed-file/')) {
        const testId = path.replace('/test/seed-file/', '')
        const chunks: Buffer[] = []
        for await (const chunk of req) chunks.push(chunk as Buffer)
        const body = JSON.parse(Buffer.concat(chunks).toString('utf-8')) as {
          name: string
          contentType: string
          base64: string
        }
        const state = getOrCreateState(testId)
        state.seededFiles.set(body.name, {
          bytes: Buffer.from(body.base64, 'base64'),
          contentType: body.contentType,
        })
        return sendJson({ ok: true })
      }
      if (method === 'POST' && path.startsWith('/test/clear/')) {
        const testId = path.replace('/test/clear/', '')
        stateStore.delete(testId)
        return sendJson({ ok: true })
      }
      if (path === '/health') return sendJson({ status: 'ok' })

      // ── Test-scoped endpoints: /{testId}/{endpoint}/... ───────────────────
      const segments = path.split('/').filter(Boolean)
      if (segments.length < 2) return sendJson('Not Found', 404)
      const testId = segments[0]!
      const endpoint = segments[1]!

      const headers: Record<string, string> = {}
      for (const [key, value] of Object.entries(req.headers)) {
        if (typeof value === 'string') headers[key] = value
      }
      const state = getOrCreateState(testId)

      // /authorize → 302 redirect to redirect_uri with ?code=...&state=...
      if (endpoint === 'authorize' && method === 'GET') {
        const query: Record<string, string> = {}
        for (const [key, value] of url.searchParams.entries()) query[key] = value

        state.authorizeRequests.push({
          timestamp: new Date().toISOString(),
          query,
          headers,
        })

        const redirectUri = query['redirect_uri']
        const stateParam = query['state']
        if (!redirectUri) return sendJson({ error: 'missing redirect_uri' }, 400)
        const dest = new URL(redirectUri)
        dest.searchParams.set('code', 'test-auth-code')
        if (stateParam) dest.searchParams.set('state', stateParam)
        return sendRedirect(dest.toString())
      }

      // /token → return access_token + refresh_token
      // A GET is Meta's long-lived token exchange, whose parameters travel in
      // the query string; it is recorded with them as its `body`.
      if (endpoint === 'token' && (method === 'POST' || method === 'GET')) {
        const chunks: Buffer[] = []
        for await (const chunk of req) chunks.push(chunk as Buffer)
        const rawBody = Buffer.concat(chunks).toString('utf-8')

        let body: Record<string, string> = {}
        const contentType = headers['content-type'] ?? ''
        if (method === 'GET') {
          body = Object.fromEntries(url.searchParams.entries())
        } else if (contentType.includes('application/json')) {
          try {
            body = JSON.parse(rawBody) as Record<string, string>
          } catch {
            body = {}
          }
        } else {
          const params = new URLSearchParams(rawBody)
          for (const [key, value] of params.entries()) body[key] = value
        }
        const grantType = body['grant_type'] ?? ''

        state.tokenRequests.push({
          timestamp: new Date().toISOString(),
          method,
          headers,
          body,
          rawBody,
          grantType,
        })

        const failureStatus = state.seededFailures.get(grantType)
        if (failureStatus !== undefined) {
          state.seededFailures.delete(grantType)
          res.writeHead(failureStatus, { 'Content-Type': 'application/json' })
          res.end(
            JSON.stringify({
              error: failureStatus >= 400 && failureStatus < 500 ? 'invalid_grant' : 'server_error',
              error_description: `Seeded failure (status ${failureStatus})`,
            })
          )
          return
        }

        // Meta: a long-lived token for the short-lived one — about 60 days,
        // and no refresh token, as Graph API answers `fb_exchange_token`.
        if (grantType === 'fb_exchange_token') {
          return sendJson({
            access_token: `meta-long-lived-${Math.random().toString(36).slice(2)}`,
            token_type: 'bearer',
            expires_in: state.tokenLifetime.expiresIn ?? 5_184_000,
          })
        }

        const accessToken = buildJwt({
          sub: 'mock-user',
          iat: Math.floor(Date.now() / 1000),
          grant: grantType,
        })
        const refreshToken =
          grantType === 'refresh_token'
            ? `rt-rotated-${Math.random().toString(36).slice(2)}`
            : 'rt-initial'
        return sendJson({
          access_token: accessToken,
          ...(state.tokenLifetime.refreshToken === false ? {} : { refresh_token: refreshToken }),
          expires_in: state.tokenLifetime.expiresIn ?? 3600,
          token_type: 'Bearer',
          scope: body['scope'] ?? '',
          ...state.tokenFields,
        })
      }

      // /api/* → seeded shape OR echo. Records every inbound request.
      if (endpoint === 'api') {
        const chunks: Buffer[] = []
        for await (const chunk of req) chunks.push(chunk as Buffer)
        const rawBody = Buffer.concat(chunks).toString('utf-8')

        let body: unknown = rawBody
        try {
          body = JSON.parse(rawBody)
        } catch {
          // Plain text or empty body — keep rawBody.
        }

        state.apiRequests.push({
          timestamp: new Date().toISOString(),
          method,
          path,
          search: url.search,
          headers,
          body,
          rawBody,
        })

        const subpath = segments.slice(2).join('/')
        const seeded = matchSeed(state, subpath, url.searchParams)
        if (seeded) {
          // A seeded `delayMs` holds the response open so a spec can exercise
          // the CALLER's timeout budget. The request is already recorded above,
          // so a spec can still assert the call was made even when the caller
          // aborts before the reply lands.
          if (seeded.delayMs > 0) {
            await new Promise((resolve) => setTimeout(resolve, seeded.delayMs))
          }
          res.writeHead(seeded.statusCode, {
            'Content-Type': 'application/json',
            ...seeded.headers,
          })
          res.end(JSON.stringify(seeded.body))
          return
        }
        return sendJson({ ok: true, path: subpath })
      }

      // /api-status/{code}/... → injected HTTP status (replaces httpstat.us)
      if (endpoint === 'api-status' && segments.length >= 3) {
        const chunks: Buffer[] = []
        for await (const chunk of req) chunks.push(chunk as Buffer)
        const rawBody = Buffer.concat(chunks).toString('utf-8')

        let body: unknown = rawBody
        try {
          body = JSON.parse(rawBody)
        } catch {
          // keep rawBody
        }

        state.apiRequests.push({
          timestamp: new Date().toISOString(),
          method,
          path,
          search: url.search,
          headers,
          body,
          rawBody,
        })

        const statusCode = parseInt(segments[2]!, 10)
        if (Number.isNaN(statusCode) || statusCode < 100 || statusCode > 599) {
          return sendJson({ error: 'invalid status code' }, 400)
        }
        res.writeHead(statusCode, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ status: statusCode }))
        return
      }

      // /file/{name} → seeded bytes OR default 1×1 PNG
      if (endpoint === 'file' && segments.length >= 3) {
        state.apiRequests.push({
          timestamp: new Date().toISOString(),
          method,
          path,
          search: url.search,
          headers,
          body: null,
          rawBody: '',
        })

        const name = segments.slice(2).join('/')
        const seeded = state.seededFiles.get(name)
        if (seeded) {
          res.writeHead(200, { 'Content-Type': seeded.contentType })
          res.end(seeded.bytes)
          return
        }
        // Default: 1×1 PNG for any file name (most specs only need an image)
        res.writeHead(200, { 'Content-Type': 'image/png' })
        res.end(DEFAULT_PNG_1x1)
        return
      }

      return sendJson('Not Found', 404)
    } catch (error) {
      // Uncaught exception in handler dispatch. Log on instrumented paths
      // so spec authors can correlate webhook 500s with the actual cause.
      // Always send a 500 so the calling fetch resolves quickly instead of
      // hanging until the client-side abort.
      if (instrumented) {
        const message = error instanceof Error ? (error.stack ?? error.message) : String(error)
        console.error(
          `[mock-server] EXCEPTION ${method} ${path} after ${String(Date.now() - startedAt)}ms: ${message}`
        )
      }
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'mock_server_internal_error' }))
      }
      return
    }
  })

  await listenOnLoopback(server, port, 'the mock server')

  const address = server.address()
  if (!address || typeof address === 'string') {
    throw new Error('startGlobalMockServer: unexpected server.address() shape')
  }
  const assignedPort = address.port

  mockServer = {
    port: assignedPort,
    stop: () => server.close(),
  }

  return assignedPort
}

/**
 * Stop the global mock server.
 */
export async function stopGlobalMockServer(): Promise<void> {
  mockServer?.stop()
  mockServer = null
  stateStore.clear()
}
