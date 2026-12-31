# Webhook Service - Outgoing Delivery with Retry and HMAC

## Overview

**Packages**: None (uses built-in `crypto` module for HMAC-SHA256)
**Purpose**: Outgoing webhook delivery with HMAC signature verification, exponential backoff retry, and delivery logging
**Ports**: WebhookDeliveryService, WebhookRepository (Application layer Context.Tags)

The webhook service delivers HTTP POST payloads to configured endpoints when events occur in Sovrium (record changes, automation triggers). Each delivery is signed with HMAC-SHA256 for authenticity verification and retried with exponential backoff on failure.

## Configuration

### Environment Variables

| Variable                 | Required | Default | Purpose                             |
| ------------------------ | -------- | ------- | ----------------------------------- |
| WEBHOOK_MAX_RETRIES      | No       | 5       | Maximum retry attempts per delivery |
| WEBHOOK_INITIAL_DELAY_MS | No       | 1000    | Initial retry delay (ms)            |
| WEBHOOK_MAX_DELAY_MS     | No       | 300000  | Maximum retry delay (5 min)         |
| WEBHOOK_TIMEOUT_MS       | No       | 10000   | HTTP request timeout (ms)           |

### Configuration Files

| File                                                    | Purpose                | Key Settings                       |
| ------------------------------------------------------- | ---------------------- | ---------------------------------- |
| `src/infrastructure/webhooks/dispatcher.ts`             | HTTP delivery + retry  | Backoff, timeout, delivery logging |
| `src/infrastructure/webhooks/signature.ts`              | HMAC signing           | Payload signature generation       |
| `src/infrastructure/webhooks/auth-headers.ts`           | Auth scheme headers    | hmac / bearer / none               |
| `src/infrastructure/webhooks/table-webhook-dispatch.ts` | Table-event dispatch   | Fan-out from a record mutation     |
| `src/infrastructure/webhooks/delivery-log-queries.ts`   | Delivery history reads | Log queries for the admin console  |

> **Three rows left this table in W8, and two of them were never true.** It named
> **src/application/ports/services/webhook-delivery-service.ts** and
> **src/application/ports/repositories/webhook-repository.ts** as port definitions
> declaring `WebhookDeliveryService` and `WebhookRepository` Context.Tags. Neither
> file has ever existed and neither tag is declared anywhere in `src/` — webhook
> delivery is called directly from `use-cases/automations/action-handlers/webhook.ts`
> and from `table-webhook-dispatch.ts`, with no port between. The third,
> **src/infrastructure/webhooks/index.ts**, is a barrel this directory does not have.
>
> The paths were caught by `Path Reference Drift`; the fiction was found by
> grepping for the tags. **The prose below this table has not been audited against
> the code** and may describe the same port layer — read `dispatcher.ts` rather
> than this page when implementing.

### Domain Models

- `src/domain/models/app/tables/webhooks/` - Webhook domain models (Effect Schema)
  - `webhook.ts` - Webhook configuration (url, events, active)
  - `auth.ts` - Authentication schemes (hmac, bearer, none)
  - `payload.ts` - Event payload structure
  - `retry.ts` - Retry policy configuration

### Database Tables

| Table                       | Schema | Purpose                                 |
| --------------------------- | ------ | --------------------------------------- |
| `system.webhook_configs`    | system | Webhook endpoint configurations         |
| `system.webhook_deliveries` | system | Delivery log (attempts, status, timing) |

## Usage

### 1. Application Port Definitions

```typescript
// src/application/ports/services/webhook-delivery-service.ts
import { Context, Effect } from 'effect'

export interface WebhookPayload {
  readonly event: string
  readonly data: unknown
  readonly timestamp: string
  readonly webhookId: string
}

export class WebhookDeliveryService extends Context.Tag('WebhookDeliveryService')<
  WebhookDeliveryService,
  {
    readonly deliver: (
      webhookId: string,
      payload: WebhookPayload
    ) => Effect.Effect<DeliveryResult, WebhookDeliveryError>
    readonly retryFailed: (
      deliveryId: string
    ) => Effect.Effect<DeliveryResult, WebhookDeliveryError>
    readonly testEndpoint: (
      url: string,
      secret: string
    ) => Effect.Effect<boolean, WebhookDeliveryError>
  }
>() {}
```

```typescript
// src/application/ports/repositories/webhook-repository.ts
export class WebhookRepository extends Context.Tag('WebhookRepository')<
  WebhookRepository,
  {
    readonly findByEvent: (event: string) => Effect.Effect<readonly WebhookConfig[], DatabaseError>
    readonly saveDelivery: (delivery: WebhookDelivery) => Effect.Effect<void, DatabaseError>
    readonly findFailedDeliveries: () => Effect.Effect<readonly WebhookDelivery[], DatabaseError>
    readonly updateDeliveryStatus: (
      id: string,
      status: DeliveryStatus
    ) => Effect.Effect<void, DatabaseError>
  }
>() {}
```

### 2. HMAC Signature Generation

```typescript
// src/infrastructure/webhooks/hmac.ts

export function generateHmacSignature(payload: string, secret: string): string {
  const hmac = new Bun.CryptoHasher('sha256', secret)
  hmac.update(payload)
  return `sha256=${hmac.digest('hex')}`
}

export function verifyHmacSignature(payload: string, secret: string, signature: string): boolean {
  const expected = generateHmacSignature(payload, secret)
  // Constant-time comparison to prevent timing attacks
  if (expected.length !== signature.length) return false
  let result = 0
  for (let i = 0; i < expected.length; i++) {
    result |= expected.charCodeAt(i) ^ signature.charCodeAt(i)
  }
  return result === 0
}
```

### 3. Effect Layer Implementation

```typescript
// src/infrastructure/webhooks/delivery.ts
import { WebhookDeliveryService } from '@/application/ports/services/webhook-delivery-service'
import { Layer, Effect, Schedule } from 'effect'
import { generateHmacSignature } from './hmac'

export const WebhookDeliveryServiceLive = Layer.effect(
  WebhookDeliveryService,
  Effect.gen(function* () {
    const webhookRepo = yield* WebhookRepository

    const deliverWithRetry = (url: string, payload: string, secret: string) =>
      Effect.tryPromise({
        try: async () => {
          const signature = generateHmacSignature(payload, secret)
          const response = await fetch(url, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Webhook-Signature': signature,
              'X-Webhook-Timestamp': new Date().toISOString(),
            },
            body: payload,
            signal: AbortSignal.timeout(10000),
          })
          if (!response.ok) throw new Error(`HTTP ${response.status}`)
          return response.status
        },
        catch: (error) => new WebhookDeliveryError({ cause: error }),
      }).pipe(
        Effect.retry(
          Schedule.exponential('1 second').pipe(
            Schedule.compose(Schedule.recurs(5)),
            Schedule.jittered
          )
        )
      )

    return WebhookDeliveryService.of({
      deliver: (webhookId, payload) =>
        Effect.gen(function* () {
          const configs = yield* webhookRepo.findByEvent(payload.event)
          const config = configs.find((c) => c.id === webhookId)
          if (!config) return { status: 'skipped' as const, attempts: 0 }

          const body = JSON.stringify(payload)
          const statusCode = yield* deliverWithRetry(config.url, body, config.secret)

          yield* webhookRepo.saveDelivery({
            webhookId,
            event: payload.event,
            statusCode,
            status: 'delivered',
            attemptCount: 1,
          })

          return { status: 'delivered' as const, attempts: 1 }
        }),
      retryFailed: (deliveryId) => Effect.succeed({ status: 'retried' as const, attempts: 1 }),
      testEndpoint: (url, secret) =>
        Effect.gen(function* () {
          const testPayload = JSON.stringify({ event: 'webhook.test', data: {} })
          yield* deliverWithRetry(url, testPayload, secret)
          return true
        }),
    })
  })
)
```

## Integration

### With Record Changes

```typescript
// Application use case: dispatch webhooks on record events
const dispatchRecordWebhooks = (tableSlug: string, recordId: string, action: string) =>
  Effect.gen(function* () {
    const webhookRepo = yield* WebhookRepository
    const webhookDelivery = yield* WebhookDeliveryService

    const event = `record.${action}`
    const configs = yield* webhookRepo.findByEvent(event)

    yield* Effect.forEach(configs, (config) =>
      webhookDelivery.deliver(config.id, {
        event,
        data: { tableSlug, recordId },
        timestamp: new Date().toISOString(),
        webhookId: config.id,
      })
    )
  })
```

### Signature Verification (Receiver Side)

```typescript
// Example for webhook receivers to verify Sovrium signatures
app.post('/webhook', async (c) => {
  const signature = c.req.header('X-Webhook-Signature')
  const body = await c.req.text()

  if (!verifyHmacSignature(body, WEBHOOK_SECRET, signature ?? '')) {
    return c.json({ error: 'Invalid signature' }, 401)
  }

  const payload = JSON.parse(body)
  // Process webhook...
  return c.json({ received: true }, 200)
})
```

### Layer-Based Architecture

| Layer              | Usage               | Pattern                                              |
| ------------------ | ------------------- | ---------------------------------------------------- |
| **Domain**         | Models + validation | Webhook config, payload, retry policy schemas        |
| **Application**    | Ports + use cases   | WebhookDeliveryService, WebhookRepository tags       |
| **Infrastructure** | Implementation      | HTTP delivery, HMAC signing, retry with Effect.retry |
| **Presentation**   | API routes          | Webhook config CRUD, test endpoint, delivery logs    |

## Testing

### Unit Tests (Bun Test)

```typescript
import { describe, expect, test } from 'bun:test'
import { generateHmacSignature, verifyHmacSignature } from '@/infrastructure/webhooks/hmac'

describe('HMAC Signature', () => {
  const secret = 'test-secret-key'
  const payload = '{"event":"record.created","data":{}}'

  test('generates valid HMAC-SHA256 signature', () => {
    const signature = generateHmacSignature(payload, secret)
    expect(signature).toStartWith('sha256=')
    expect(signature.length).toBe(71) // "sha256=" + 64 hex chars
  })

  test('verifies valid signature', () => {
    const signature = generateHmacSignature(payload, secret)
    expect(verifyHmacSignature(payload, secret, signature)).toBe(true)
  })

  test('rejects invalid signature', () => {
    expect(verifyHmacSignature(payload, secret, 'sha256=invalid')).toBe(false)
  })
})
```

### E2E Tests (Playwright)

```typescript
// specs/api/webhooks/webhook-delivery.spec.ts
import { test, expect } from '@playwright/test'
import type { WebhookTestHelper } from '../fixtures/webhook'

test('webhook delivered with valid HMAC signature', async ({ request, webhookHelper }) => {
  // Register webhook endpoint
  const endpoint = await webhookHelper.createReceiver()

  // Configure webhook in Sovrium
  await request.post('/api/webhooks', {
    data: {
      url: endpoint.url,
      secret: endpoint.secret,
      events: ['record.created'],
    },
  })

  // Trigger event
  await request.post('/api/tables/tasks/records', {
    data: { name: 'New Task' },
  })

  // Verify delivery
  const deliveries = await webhookHelper.getDeliveries()
  expect(deliveries).toHaveLength(1)
  expect(deliveries[0].signatureValid).toBe(true)
  expect(deliveries[0].payload.event).toBe('record.created')
})
```

### Test Fixture

```typescript
// specs/fixtures/webhook.ts
export class WebhookTestHelper {
  private deliveries: WebhookDelivery[] = []
  private server: ReturnType<typeof Bun.serve> | null = null

  async createReceiver(port = 0): Promise<{ url: string; secret: string }> {
    const secret = crypto.randomUUID()
    this.server = Bun.serve({
      port,
      fetch: async (req) => {
        const body = await req.text()
        const signature = req.headers.get('X-Webhook-Signature') ?? ''
        this.deliveries.push({
          payload: JSON.parse(body),
          signature,
          signatureValid: verifyHmacSignature(body, secret, signature),
          receivedAt: new Date().toISOString(),
        })
        return new Response('OK', { status: 200 })
      },
    })
    return { url: `http://localhost:${this.server.port}`, secret }
  }

  getDeliveries() {
    return this.deliveries
  }
  async cleanup() {
    this.server?.stop()
  }
}
```

## References

- Web Crypto API: https://developer.mozilla.org/en-US/docs/Web/API/SubtleCrypto
- Bun Crypto: https://bun.sh/docs/api/hashing
- Webhook Domain Models: `src/domain/models/app/tables/webhooks/`
- Effect Retry/Schedule: https://effect.website/docs/scheduling
- Effect Service Layer: @docs/infrastructure/framework/effect.md
- Test Fixture: `specs/fixtures/webhook.ts`
