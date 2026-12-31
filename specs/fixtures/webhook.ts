/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHmac } from 'node:crypto'
import { listenOnLoopback } from './mock-readiness'

/**
 * Webhook Test Helper for E2E Testing
 *
 * Provides a real HTTP server that receives outgoing webhook deliveries
 * and records them for test assertions. Runs as an in-process Hono server
 * started in global-setup.ts.
 *
 * Each test gets isolation via unique path prefixes (like Mailpit's testId).
 *
 * @example
 * ```typescript
 * const webhook = new WebhookTestHelper({ testId: 'test123' })
 *
 * // Get the URL to configure as webhook target in your app
 * const url = webhook.getEndpointUrl()
 * // e.g., 'http://127.0.0.1:4200/webhook/test123'
 *
 * // ... trigger webhook delivery in your app ...
 *
 * // Wait for and assert on received webhook
 * const payload = await webhook.waitForWebhook()
 * expect(payload.body.event).toBe('record.created')
 *
 * // Verify HMAC signature
 * expect(webhook.verifySignature(payload, 'my-secret')).toBe(true)
 * ```
 */
export class WebhookTestHelper {
  private readonly explicitPort: number | undefined
  /** Unique test ID for path isolation */
  readonly testId: string

  constructor(options?: { port?: number; testId?: string }) {
    this.explicitPort = options?.port
    this.testId = options?.testId ?? generateWebhookTestId()
  }

  /**
   * Resolved each time an address is needed, never in the constructor: a spec may
   * build the helper at module scope, and `playwright test --list` loads the
   * file without running the global setup that exports the port.
   */
  private get port(): number {
    return this.explicitPort ?? resolveWebhookTestPort()
  }

  private get baseUrl(): string {
    return `http://127.0.0.1:${this.port}`
  }

  /**
   * Get the webhook endpoint URL to configure in your app.
   * Each test gets a unique path for isolation.
   */
  getEndpointUrl(): string {
    return `${this.baseUrl}/webhook/${this.testId}`
  }

  /**
   * Get all received webhook payloads for this test.
   */
  async getReceivedPayloads(): Promise<readonly WebhookPayload[]> {
    const res = await fetch(`${this.baseUrl}/test/payloads/${this.testId}`)
    if (!res.ok) throw new Error(`Failed to get webhook payloads: ${res.status}`)
    const data = (await res.json()) as { payloads: WebhookPayload[] }
    return data.payloads
  }

  /**
   * Get the most recent webhook payload for this test.
   */
  async getLastPayload(): Promise<WebhookPayload | undefined> {
    const payloads = await this.getReceivedPayloads()
    return payloads[payloads.length - 1]
  }

  /**
   * Wait for a webhook matching the optional predicate.
   *
   * @param predicate - Optional filter function
   * @param options - Timeout options
   */
  async waitForWebhook(
    predicate?: (p: WebhookPayload) => boolean,
    options?: { timeout?: number; interval?: number }
  ): Promise<WebhookPayload> {
    const timeout = options?.timeout ?? (process.env.CI ? 15_000 : 5000)
    const interval = options?.interval ?? 100
    const startTime = Date.now()

    while (Date.now() - startTime < timeout) {
      const payloads = await this.getReceivedPayloads()
      const match = predicate ? payloads.find(predicate) : payloads[payloads.length - 1]
      if (match) return match
      await new Promise((resolve) => setTimeout(resolve, interval))
    }

    throw new Error(`Webhook not received within ${timeout}ms (testId: ${this.testId})`)
  }

  /**
   * Verify the HMAC-SHA256 signature of a webhook payload.
   */
  verifySignature(payload: WebhookPayload, secret: string): boolean {
    if (!payload.signature) return false
    const expected = createHmac('sha256', secret).update(payload.rawBody).digest('hex')
    return payload.signature === expected || payload.signature === `sha256=${expected}`
  }

  /**
   * Clear all recorded payloads for this test.
   */
  async clearPayloads(): Promise<void> {
    const res = await fetch(`${this.baseUrl}/test/payloads/${this.testId}`, { method: 'DELETE' })
    if (!res.ok) throw new Error(`Failed to clear webhook payloads: ${res.status}`)
  }

  /**
   * Get environment variables for Sovrium webhook configuration.
   */
  getEnv() {
    return {
      WEBHOOK_TEST_URL: this.getEndpointUrl(),
      WEBHOOK_TEST_PORT: this.port.toString(),
    }
  }
}

// ============================================================================
// Types
// ============================================================================

export interface WebhookPayload {
  readonly timestamp: string
  readonly method: string
  readonly path: string
  readonly headers: Readonly<Record<string, string>>
  readonly body: unknown
  readonly rawBody: string
  readonly signature: string | null
}

// ============================================================================
// Helpers
// ============================================================================

function generateWebhookTestId(): string {
  const timestamp = Date.now().toString(36)
  const random = Math.random().toString(36).substring(2, 8)
  return `wh${timestamp}${random}`
}

/**
 * Resolve the port a `WebhookTestHelper` client should target.
 *
 * Local runs: `global-setup.ts` starts the receiver and sets
 * `WEBHOOK_TEST_PORT`; if it's somehow unset we fall back to 4200.
 *
 * CI runs: the same, on a free port. If the variable is missing under CI the
 * setup did not run, so fail loudly here rather than silently aiming at 4200 (nothing listens
 * there in shared-container mode). Mirrors `resolveMockServerPort()` in
 * mock-server.ts.
 */
function resolveWebhookTestPort(): number {
  const fromEnv = process.env.WEBHOOK_TEST_PORT
  if (fromEnv) return parseInt(fromEnv, 10)
  if (process.env.CI) {
    throw new Error(
      'WEBHOOK_TEST_PORT is not set — specs/global-setup.ts starts the receiver and exports it, so the setup did not run.'
    )
  }
  return 4200
}

// ============================================================================
// Global webhook receiver lifecycle (called from global-setup.ts)
// ============================================================================

/** In-memory storage for received webhooks, keyed by testId */
const payloadStore = new Map<string, WebhookPayload[]>()

let webhookServer: { port: number; stop: () => void } | null = null

/**
 * Start global webhook receiver server.
 * Runs an in-process HTTP server that captures all POST requests.
 *
 * @param port - TCP port to listen on. Pass `0` to let the OS assign an
 *   ephemeral port (required when multiple CI jobs share a runner). The assigned port is returned to the caller, who
 *   should export it via `WEBHOOK_TEST_PORT` so `WebhookTestHelper`
 *   instances pick it up.
 * @returns The actual port the server is listening on.
 */
export async function startGlobalWebhookReceiver(port: number = 4200): Promise<number> {
  if (webhookServer) return webhookServer.port

  const { createServer } = await import('node:http')

  const server = createServer(async (req, res) => {
    const path = req.url ?? '/'
    const method = req.method ?? 'GET'

    const sendJson = (data: unknown, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(data))
    }

    if (method === 'GET' && path.startsWith('/test/payloads/')) {
      const testId = path.replace('/test/payloads/', '')
      const payloads = payloadStore.get(testId) ?? []
      return sendJson({ payloads, count: payloads.length })
    }

    if (method === 'DELETE' && path.startsWith('/test/payloads/')) {
      const testId = path.replace('/test/payloads/', '')
      payloadStore.delete(testId)
      return sendJson({ ok: true })
    }

    if (path === '/health') {
      return sendJson({ status: 'ok' })
    }

    if (method === 'POST' && path.startsWith('/webhook/')) {
      const testId = path.replace('/webhook/', '')
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(chunk as Buffer)
      const rawBody = Buffer.concat(chunks).toString('utf-8')
      let body: unknown
      try {
        body = JSON.parse(rawBody)
      } catch {
        body = rawBody
      }

      const headers: Record<string, string> = {}
      for (const [key, value] of Object.entries(req.headers)) {
        if (typeof value === 'string') headers[key] = value
      }

      const payload: WebhookPayload = {
        timestamp: new Date().toISOString(),
        method,
        path,
        headers,
        body,
        rawBody,
        signature: headers['x-webhook-signature'] ?? headers['x-hub-signature-256'] ?? null,
      }

      const existing = payloadStore.get(testId) ?? []
      existing.push(payload)
      payloadStore.set(testId, existing)

      return sendJson({ received: true })
    }

    return sendJson('Not Found', 404)
  })

  await listenOnLoopback(server, port, 'the webhook receiver')

  // Read back the actual assigned port — when port=0, the OS picks an
  // ephemeral port and we need to surface it to the caller.
  const address = server.address()
  if (!address || typeof address === 'string') {
    throw new Error('startGlobalWebhookReceiver: unexpected server.address() shape')
  }
  const assignedPort = address.port

  webhookServer = {
    port: assignedPort,
    stop: () => server.close(),
  }

  return assignedPort
}

/**
 * Stop global webhook receiver server.
 */
export async function stopGlobalWebhookReceiver(): Promise<void> {
  webhookServer?.stop()
  webhookServer = null
  payloadStore.clear()
}
