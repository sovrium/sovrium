# Table Webhooks

> **Feature Area**: Tables - Outgoing Webhooks
> **Schema**: `src/domain/models/app/tables/webhooks/`
> **API Routes**: `GET /api/tables/:tableId/webhooks`, `POST /api/tables/:tableId/webhooks`, `PATCH /api/tables/:tableId/webhooks/:webhookId`, `DELETE /api/tables/:tableId/webhooks/:webhookId`

---

## Overview

Sovrium's automation engine already supports `record` triggers (fire on table CRUD events) combined with `webhook.send` actions (dispatch HTTP requests). However, configuring a full automation for a simple "notify this URL when a record changes" use case requires significant boilerplate: defining a named automation, a trigger block, and an action block.

**Table webhooks** provide a streamlined shorthand for the most common webhook pattern: **fire an outgoing HTTP request when records in a table are created, updated, or deleted**.

### Relationship to Automations

Table webhooks are **syntactic sugar** over automations. Under the hood, Sovrium expands each table webhook into an equivalent automation with a `record` trigger and `webhook.send` action. This means:

- Table webhooks inherit retry/failure behavior from the automation engine
- Webhook delivery logs are accessible through the automation runs API
- Developers can "graduate" from table webhooks to full automations when they need conditions, multi-step workflows, or complex transformations

### Comparable products

| Platform     | Implementation                                                        |
| ------------ | --------------------------------------------------------------------- |
| **Airtable** | Webhooks created through its REST API, signed with HMAC               |
| **Baserow**  | Webhooks per table: pick the events and the URL                       |
| **NocoDB**   | Webhooks after an insert, an update or a delete, with custom payloads |
| **Directus** | Event hooks in its flows engine                                       |

### Sovrium Approach

- **Configuration-as-code**: Webhooks defined inline on each table, not through UI or API
- **HMAC signing by default**: Every webhook can be verified by the receiver
- **Automatic expansion**: Table webhooks expand to automations internally
- **Self-hosted**: No external webhook infrastructure, all processing local
- **Payload control**: Include/exclude fields, include previous values on update

---

## US-TABLES-TABLE-WEBHOOKS-001: Configure Outgoing Webhooks Per Table

**As a** developer building a Sovrium app,
**I want to** define outgoing webhooks on each table that fire on record CRUD events,
**so that** external services are notified in real-time when my data changes without writing full automations.

### Configuration

```yaml
tables:
  - name: orders
    fields:
      - name: customer
        type: text
      - name: total
        type: currency
      - name: status
        type: single-select
        options: ['pending', 'processing', 'shipped', 'delivered']
    webhooks:
      - name: notify-fulfillment
        url: https://fulfillment.example.com/webhooks/orders
        events: [create, update]
        enabled: true

      - name: sync-analytics
        url: https://analytics.example.com/ingest
        events: [create, update, delete]
        enabled: true

      - name: audit-deletions
        url: https://audit.example.com/hooks/orders
        events: [delete]
        enabled: false # temporarily disabled
```

### Default Payload Format

```json
{
  "event": "record.create",
  "table": "orders",
  "timestamp": "2026-04-05T14:30:00Z",
  "webhook": "notify-fulfillment",
  "data": {
    "record": {
      "id": "rec_abc123",
      "customer": "Acme Corp",
      "total": 1500.0,
      "status": "pending",
      "createdAt": "2026-04-05T14:30:00Z"
    }
  }
}
```

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                         | Status |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-WEBHOOKS-001          | Webhooks defined in `tables[].webhooks` array with `name`, `url`, and `events`                                                    | ✅     |
| APP-TABLES-WEBHOOKS-002          | Supported events: `create`, `update`, `delete`                                                                                    | ✅     |
| APP-TABLES-WEBHOOKS-003          | Multiple webhooks can be configured per table                                                                                     | ✅     |
| APP-TABLES-WEBHOOKS-004          | Webhook names must be unique within a table                                                                                       | ✅     |
| APP-TABLES-WEBHOOKS-005          | `enabled` flag defaults to `true` when omitted                                                                                    | ✅     |
| APP-TABLES-WEBHOOKS-006          | Disabled webhooks are not triggered                                                                                               | ✅     |
| APP-TABLES-WEBHOOKS-007          | Payload includes event type, table name, timestamp, and record data                                                               | ✅     |
| APP-TABLES-WEBHOOKS-008          | Schema validation error for empty `events` array                                                                                  | ✅     |
| APP-TABLES-WEBHOOKS-009          | Schema validation error for invalid event type                                                                                    | ✅     |
| APP-TABLES-WEBHOOKS-010          | Schema validation error for invalid URL format                                                                                    | ✅     |
| API-TABLES-WEBHOOKS-020          | Listing a table's webhooks answers a non-admin the same 404 as a table that does not exist, whether or not she may read the table | ✅     |
| API-TABLES-WEBHOOKS-021          | An admin still lists the webhooks of every table                                                                                  | ✅     |
| APP-TABLES-WEBHOOKS-REGRESSION-2 | An admin lists the webhooks of every table                                                                                        | ✅     |
| API-TABLES-WEBHOOKS-028          | In an app whose custom role outranks `admin`, the built-in admin still lists, reads, retries and tests a table’s webhooks         | ✅     |
| API-TABLES-WEBHOOKS-029          | In the same app the top custom role manages the webhooks, and a role below `admin` is refused as for a missing table              | ✅     |
| APP-TABLES-WEBHOOKS-REGRESSION-4 | An outranked built-in admin still manages a table’s webhooks                                                                      | ✅     |
| APP-TABLES-WEBHOOKS-REGRESSION-5 | The top custom role manages webhooks and a role below admin does not                                                              | ✅     |
| APP-TABLES-WEBHOOKS-039          | In an app with no auth, a record written by an anonymous caller still sends its webhook to the configured URL                     | ✅     |
| APP-TABLES-WEBHOOKS-REGRESSION-3 | A lead written in an app with no auth reaches the sales receiver                                                                  | ✅     |

### Who may manage a table's webhooks (`-020` to `-027`)

A webhook's URL is often a credential in its own right: a chat incoming-webhook or a no-code hook carries its token in the URL. The five management routes are the list, the delivery list, one delivery, a retry and a test delivery.

The rule: **managing a table's webhooks is an admin's.** All five routes answer every other caller the same `404` as a table that does not exist, and the two sends send nothing.

### Implementation References

- **Schema**: `src/domain/models/app/tables/webhooks/`

---

## US-TABLES-TABLE-WEBHOOKS-002: Webhook Authentication

**As a** developer,
**I want to** configure authentication for outgoing webhooks,
**so that** receiving endpoints can verify that requests genuinely came from my Sovrium app.

### Configuration

```yaml
env:
  # `$env` in webhook auth reads only variables declared here
  - key: PARTNER_WEBHOOK_SECRET
  - key: SERVICE_API_KEY
  - key: API_BEARER_TOKEN

tables:
  - name: orders
    fields:
      - name: customer
        type: text
    webhooks:
      # HMAC signature (most secure, recommended)
      - name: secure-webhook
        url: https://partner.example.com/hooks
        events: [create, update]
        auth:
          type: hmac
          secret: $env.PARTNER_WEBHOOK_SECRET
          algorithm: sha256
          header: X-Signature-256

      # API key in header
      - name: api-key-webhook
        url: https://service.example.com/ingest
        events: [create]
        auth:
          type: apiKey
          key: $env.SERVICE_API_KEY
          header: X-API-Key

      # Bearer token
      - name: bearer-webhook
        url: https://api.example.com/webhooks
        events: [create, update, delete]
        auth:
          type: bearer
          token: $env.API_BEARER_TOKEN

      # No authentication (public endpoint)
      - name: public-webhook
        url: https://hooks.example.com/public
        events: [create]
        # auth omitted = no authentication
```

### HMAC Signature Format

For HMAC authentication, Sovrium signs the request body and includes the signature in the configured header:

```
X-Signature-256: sha256=a1b2c3d4e5f6...
```

The receiver can verify by computing `HMAC-SHA256(secret, requestBody)` and comparing.

### Environment References

A `$env.NAME` in `secret`, `key` or `token` resolves exactly like every other `$env` in the configuration: only variables declared in `app.env` are readable, the operator's value first and the declared `default` second. A reference to a variable the app does not declare is refused when the configuration is decoded — at boot and by `sovrium validate` — with a message naming the variable to declare, even when the operator's environment sets it.

### What the delivery log keeps

The delivery log records which headers a delivery sent, never the value of a credential: every header the webhook's `auth` produces — `Authorization`, the API-key header under whatever name it is configured, the signature header — is stored with its value replaced by `***`, before the row is written. The receiver gets the real values. A credential is therefore read where it is used, on the receiving side, and never back out of the log.

### Acceptance Criteria

| Spec ID                 | Criterion                                                                                                                                                                                                            | Status |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-WEBHOOKS-011 | HMAC auth computes signature of request body and includes in header                                                                                                                                                  | ✅     |
| APP-TABLES-WEBHOOKS-012 | HMAC supports `sha256` and `sha1` algorithms                                                                                                                                                                         | ✅     |
| APP-TABLES-WEBHOOKS-013 | API key auth sends configured key in specified header                                                                                                                                                                | ✅     |
| APP-TABLES-WEBHOOKS-014 | Bearer auth sends token in `Authorization: Bearer <token>` header                                                                                                                                                    | ✅     |
| APP-TABLES-WEBHOOKS-015 | Webhooks without `auth` send no authentication headers                                                                                                                                                               | ✅     |
| APP-TABLES-WEBHOOKS-016 | Secrets support `$env.` references for environment variable injection                                                                                                                                                | ✅     |
| APP-TABLES-WEBHOOKS-017 | Schema validation error for HMAC auth without `secret`                                                                                                                                                               | ✅     |
| APP-TABLES-WEBHOOKS-018 | Schema validation error for API key auth without `key` or `header`                                                                                                                                                   | ✅     |
| APP-TABLES-WEBHOOKS-040 | A declared `$env` variable in webhook auth reaches the receiver with its value                                                                                                                                       | ✅     |
| APP-TABLES-WEBHOOKS-041 | Webhook auth reading an undeclared `$env` variable is refused at boot                                                                                                                                                | ✅     |
| APP-TABLES-WEBHOOKS-042 | `sovrium validate` refuses webhook auth reading an undeclared `$env` variable                                                                                                                                        | ✅     |
| APP-TABLES-WEBHOOKS-069 | The delivery log stores every credential header a webhook sends (a bearer token, an API key under any header name, a signature) with its value redacted, test sends included, while the receiver gets the real value | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/tables/webhooks/`

---

## US-TABLES-TABLE-WEBHOOKS-003: Webhook Retry Policy

**As a** developer,
**I want to** configure retry behavior for failed webhook deliveries,
**so that** transient failures don't cause lost notifications.

### Configuration

```yaml
tables:
  - name: orders
    fields:
      - name: customer
        type: text
    webhooks:
      - name: reliable-webhook
        url: https://partner.example.com/hooks
        events: [create, update, delete]
        retry:
          maxAttempts: 5

      - name: fire-and-forget
        url: https://analytics.example.com/ingest
        events: [create]
        retry:
          maxAttempts: 0 # No retries
```

### Default Retry Policy

When `retry` is omitted, Sovrium applies sensible defaults:

| Setting       | Default Value | Description                                    |
| ------------- | ------------- | ---------------------------------------------- |
| `maxAttempts` | 3             | Number of retry attempts after initial failure |

`maxAttempts` takes at most 10, so that one webhook pointed at a receiver that is gone for good cannot keep the delivery engine busy for days. Each retry waits a random share of one, two, four… up to sixty seconds, or the `Retry-After` a busy receiver names, at most one hour; the wait is not configurable.

### Failure Conditions

A delivery is considered failed when:

- HTTP response status is 4xx or 5xx
- Connection timeout (30 seconds default)
- DNS resolution failure
- TLS/SSL handshake failure

A delivery is considered successful when:

- HTTP response status is 2xx

### Acceptance Criteria

| Spec ID                 | Criterion                                                                                                                                       | Status |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-WEBHOOKS-019 | Default retry policy applied when `retry` is omitted (3 retries, exponential backoff with full jitter)                                          | ✅     |
| APP-TABLES-WEBHOOKS-020 | `maxAttempts: 0` disables retries entirely                                                                                                      | ✅     |
| APP-TABLES-WEBHOOKS-021 | With `SOVRIUM_DEV_RETRY_DELAY=max`, a failing delivery is retried one second, then two seconds later, and its log names the exponential policy  | ✅     |
| APP-TABLES-WEBHOOKS-022 | A delivery that keeps failing is attempted exactly `1 + maxAttempts` times, `maxAttempts` being its only retry setting                          | ✅     |
| APP-TABLES-WEBHOOKS-023 | HTTP 4xx and 5xx responses trigger retry                                                                                                        | ✅     |
| APP-TABLES-WEBHOOKS-024 | Connection timeouts trigger retry                                                                                                               | ✅     |
| APP-TABLES-WEBHOOKS-025 | HTTP 2xx response is treated as successful delivery                                                                                             | ✅     |
| APP-TABLES-WEBHOOKS-026 | Schema validation error for maxAttempts < 0                                                                                                     | ✅     |
| APP-TABLES-WEBHOOKS-027 | A webhook `retry` naming `backoff` is refused at validation, naming exponential backoff with full jitter                                        | ✅     |
| APP-TABLES-WEBHOOKS-070 | A policy asking for more than 10 retries is refused at startup, naming `maxAttempts` and the bound                                              | ✅     |
| APP-TABLES-WEBHOOKS-071 | A webhook `retry` naming `initialDelay` is refused at validation, naming the first wait and `Retry-After`                                       | ✅     |
| APP-TABLES-WEBHOOKS-072 | A webhook `retry` naming `maxDelay` is refused at validation, naming the sixty-second cap and the one-hour `Retry-After`                        | ✅     |
| APP-TABLES-WEBHOOKS-078 | A receiver that answers 503 with `Retry-After: 3` gets the next delivery no sooner than three seconds later                                     | ✅     |
| APP-TABLES-WEBHOOKS-079 | A receiver that answers 429 with a `Retry-After` longer than one hour is not asked again at once: the delivery waits in the outbox for one hour | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/tables/webhooks/`

---

## US-TABLES-TABLE-WEBHOOKS-004: Webhook Payload Customization

**As a** developer,
**I want to** customize which fields are included in webhook payloads and optionally include previous values on update,
**so that** receiving services get exactly the data they need without over-fetching.

### Configuration

```yaml
tables:
  - name: orders
    fields:
      - name: customer
        type: text
      - name: total
        type: currency
      - name: status
        type: single-select
        options: ['pending', 'processing', 'shipped', 'delivered']
      - name: internal-notes
        type: long-text
    webhooks:
      - name: status-webhook
        url: https://fulfillment.example.com/hooks
        events: [update]
        payload:
          includeFields: [customer, status, total] # Only send these fields
          includePreviousValues: true # Include old values on update
          includeMetadata: true # Include createdAt, updatedAt

      - name: minimal-webhook
        url: https://analytics.example.com/events
        events: [create, delete]
        payload:
          excludeFields: [internal-notes] # Send all except these
          includePreviousValues: false
```

### Payload with Previous Values (update event)

```json
{
  "event": "record.update",
  "table": "orders",
  "timestamp": "2026-04-05T15:00:00Z",
  "webhook": "status-webhook",
  "data": {
    "record": {
      "id": "rec_abc123",
      "customer": "Acme Corp",
      "status": "shipped",
      "total": 1500.0
    },
    "previousValues": {
      "status": "processing"
    },
    "changedFields": ["status"]
  }
}
```

### Fields no role may read

A payload carries the full record, whoever wrote it, narrowed only by the webhook's `payload` options — with one exception applied first: a field whose `permissions.fields` read rule admits no role is never sent. It is absent from `record`, from `previousValues` and from `changedFields`, and naming it in `includeFields` does not bring it back. A field that at least one role may read, an admin-only one included, is sent as usual.

### Acceptance Criteria

| Spec ID                 | Criterion                                                                                                                                                                                                                | Status |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TABLES-WEBHOOKS-028 | `includeFields` limits payload to only listed fields                                                                                                                                                                     | ✅     |
| APP-TABLES-WEBHOOKS-029 | `excludeFields` sends all fields except those listed                                                                                                                                                                     | ✅     |
| APP-TABLES-WEBHOOKS-030 | `includeFields` and `excludeFields` are mutually exclusive (validation error if both set)                                                                                                                                | ✅     |
| APP-TABLES-WEBHOOKS-031 | `includePreviousValues: true` adds `previousValues` object on update events                                                                                                                                              | ✅     |
| APP-TABLES-WEBHOOKS-032 | `previousValues` only contains fields that actually changed                                                                                                                                                              | ✅     |
| APP-TABLES-WEBHOOKS-033 | `changedFields` array lists names of modified fields on update events                                                                                                                                                    | ✅     |
| APP-TABLES-WEBHOOKS-034 | `includeMetadata: true` adds `createdAt` and `updatedAt` to record data                                                                                                                                                  | ✅     |
| APP-TABLES-WEBHOOKS-035 | Default payload includes all fields without previous values                                                                                                                                                              | ✅     |
| APP-TABLES-WEBHOOKS-036 | Schema validation error when `includeFields` references non-existent field                                                                                                                                               | ✅     |
| APP-TABLES-WEBHOOKS-037 | Record ID is always included regardless of field filters                                                                                                                                                                 | ✅     |
| APP-TABLES-WEBHOOKS-038 | The record id in a delivery is the value the records API returned when the record was created (same value, same type) on create, update and delete alike                                                                 | ✅     |
| APP-TABLES-WEBHOOKS-068 | A field whose read rule admits no role is never sent in a webhook payload (not in the record, the previous values or the changed fields, and not when `includeFields` names it), while a field one role may read is sent | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/tables/webhooks/`

---

## US-TABLES-TABLE-WEBHOOKS-005: Webhook Delivery Logs

**As a** developer,
**I want to** view webhook delivery history including successes and failures,
**so that** I can debug integration issues and monitor webhook reliability.

### API Endpoints

```
# List delivery logs for a table webhook
GET /api/tables/:tableName/webhooks/:webhookName/deliveries
    ?status=failed          # Filter: all, success, failed
    &limit=50               # Pagination
    &cursor=del_xyz789      # Cursor-based pagination

# Get single delivery details
GET /api/tables/:tableName/webhooks/:webhookName/deliveries/:deliveryId

# Manually retry a failed delivery
POST /api/tables/:tableName/webhooks/:webhookName/deliveries/:deliveryId/retry
```

### Delivery Log Response

```json
{
  "deliveries": [
    {
      "id": "del_abc123",
      "webhookName": "notify-fulfillment",
      "event": "record.create",
      "status": "success",
      "httpStatus": 200,
      "attemptCount": 1,
      "requestedAt": "2026-04-05T14:30:00Z",
      "completedAt": "2026-04-05T14:30:01Z",
      "duration": 450,
      "error": null
    },
    {
      "id": "del_def456",
      "webhookName": "notify-fulfillment",
      "event": "record.update",
      "status": "failed",
      "httpStatus": 503,
      "attemptCount": 3,
      "requestedAt": "2026-04-05T15:00:00Z",
      "completedAt": "2026-04-05T15:05:30Z",
      "duration": null,
      "error": "Service Unavailable after 3 attempts"
    }
  ],
  "nextCursor": "del_ghi789",
  "totalCount": 142
}
```

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                          | Status |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-TABLES-WEBHOOKS-001          | GET /deliveries returns paginated delivery history                                                                                 | ✅     |
| API-TABLES-WEBHOOKS-002          | Delivery logs include status, httpStatus, attemptCount, timestamps, and duration                                                   | ✅     |
| API-TABLES-WEBHOOKS-003          | Filter deliveries by status (all, success, failed)                                                                                 | ✅     |
| API-TABLES-WEBHOOKS-004          | Cursor-based pagination for delivery logs                                                                                          | ✅     |
| API-TABLES-WEBHOOKS-005          | GET /deliveries/:id returns full delivery details including request/response bodies                                                | ✅     |
| API-TABLES-WEBHOOKS-006          | POST /deliveries/:id/retry re-sends the original payload                                                                           | ✅     |
| API-TABLES-WEBHOOKS-007          | Manual retry creates a new delivery log entry                                                                                      | ✅     |
| API-TABLES-WEBHOOKS-008          | Returns 404 for non-existent webhook or delivery                                                                                   | ✅     |
| API-TABLES-WEBHOOKS-009          | The delivery list shows a delivery that has just settled                                                                           | ✅     |
| API-TABLES-WEBHOOKS-010          | Returns 401 for unauthenticated requests                                                                                           | ✅     |
| API-TABLES-WEBHOOKS-022          | The delivery list answers a member who reads and writes the table the same 404 as a table that does not exist                      | ✅     |
| API-TABLES-WEBHOOKS-023          | One delivery answers a member who reads and writes the table the same 404 as a table that does not exist                           | ✅     |
| API-TABLES-WEBHOOKS-024          | Retrying a delivery answers a member who reads and writes the table the same 404 as a table that does not exist, and sends nothing | ✅     |
| API-TABLES-WEBHOOKS-025          | An admin still lists, opens and retries a delivery                                                                                 | ✅     |
| API-TABLES-WEBHOOKS-REGRESSION-2 | An admin opens and retries a delivery                                                                                              | ✅     |

### Implementation References

- **Schema**: `src/domain/models/api/tables/webhooks.ts`

---

## US-TABLES-TABLE-WEBHOOKS-006: Webhook Testing

**As a** developer,
**I want to** send a test payload to a webhook endpoint,
**so that** I can verify my integration works before relying on it in production.

### API Endpoint

```
POST /api/tables/:tableName/webhooks/:webhookName/test
```

### Test Payload

The test endpoint sends a sample payload with synthetic data matching the table's field structure:

```json
{
  "event": "webhook.test",
  "table": "orders",
  "timestamp": "2026-04-05T16:00:00Z",
  "webhook": "notify-fulfillment",
  "test": true,
  "data": {
    "record": {
      "id": "rec_test_000",
      "customer": "Test Customer",
      "total": 0,
      "status": "pending",
      "createdAt": "2026-04-05T16:00:00Z"
    }
  }
}
```

### Test Response

```json
{
  "success": true,
  "httpStatus": 200,
  "duration": 320,
  "responseBody": "{\"ok\": true}",
  "error": null
}
```

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                                      | Status |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------ |
| API-TABLES-WEBHOOKS-011                  | POST /test sends a test payload to the configured URL                                                                          | ✅     |
| API-TABLES-WEBHOOKS-012                  | Test payload includes `"test": true` flag for receiver identification                                                          | ✅     |
| API-TABLES-WEBHOOKS-013                  | Test payload uses `webhook.test` event type                                                                                    | ✅     |
| API-TABLES-WEBHOOKS-014                  | Test payload includes sample data matching table field structure                                                               | ✅     |
| API-TABLES-WEBHOOKS-015                  | Test response includes success status, HTTP status, and duration                                                               | ✅     |
| API-TABLES-WEBHOOKS-016                  | Test respects webhook authentication config (HMAC, API key, Bearer)                                                            | ✅     |
| API-TABLES-WEBHOOKS-017                  | Test creates a delivery log entry tagged as test                                                                               | ✅     |
| API-TABLES-WEBHOOKS-018                  | Returns 404 for non-existent table or webhook                                                                                  | ✅     |
| API-TABLES-WEBHOOKS-019                  | Returns 502 with error details when endpoint is unreachable                                                                    | ✅     |
| API-TABLES-WEBHOOKS-026                  | A test delivery answers a member who reads and writes the table the same 404 as a table that does not exist, and sends nothing | ✅     |
| API-TABLES-WEBHOOKS-027                  | An admin still sends a test delivery                                                                                           | ✅     |
| API-TABLES-WEBHOOKS-TESTING-REGRESSION-2 | An admin sends a test delivery                                                                                                 | ✅     |

### Implementation References

- **Schema**: `src/domain/models/api/tables/webhooks.ts`

---

## US-TABLES-TABLE-WEBHOOKS-007: Every Road That Writes a Record Fires Its Webhooks and Record Automations

**As a** developer integrating a Sovrium table with other systems,
**I want to** see a table's webhooks and record automations fire whichever way a record was written or restored,
**so that** a receiver and an automation see every record — not only the ones written through the records API.

The records API's single create, update and delete fire the table's record automations, then its webhooks. A hosted form, the AI chat, an upsert, a batch call (the road the CSV import takes), and an automation step write the same rows and owe the same two side effects: once per row written, with the same payload. An upsert fires `create` for a row it inserts and `update` for a row it matches. A failing receiver never fails the write. `sovrium seed` loads data without firing either: seeding demo or fixture data must not notify production receivers or run email automations on every reset. Restoring a record from the trash fires the `restore` event, once per record, on the single and the batch route; a webhook or record trigger that does not list `restore` sees nothing new. A CSV import fires once per imported row, like any other write, unless the table declares `import: { fireEvents: false }`: an import into that table then fires neither, while every other way of writing to it still does.

```yaml
tables:
  - name: leads
    fields:
      - name: name
        type: single-line-text
      - name: email
        type: email
    import:
      fireEvents: false
    webhooks:
      - name: crm-sync
        url: https://crm.example.com/hooks/leads
        events: [create, update, delete, restore]
```

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                                                                                                       | Status |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-WEBHOOKS-043          | A record created by a hosted form submission fires the table create webhook and its record-create automation once each                                                                                          | ✅     |
| APP-TABLES-WEBHOOKS-044          | A record created through the AI chat fires the table create webhook and its record-create automation once each                                                                                                  | ✅     |
| APP-TABLES-WEBHOOKS-045          | A record updated through the AI chat fires the table update webhook and its record-update automation once each                                                                                                  | ✅     |
| APP-TABLES-WEBHOOKS-046          | A record deleted through the AI chat fires the table delete webhook and its record-delete automation once each                                                                                                  | ✅     |
| APP-TABLES-WEBHOOKS-047          | An upsert fires the create webhook and automation for the row it inserts and the update ones for the row it matches, once each                                                                                  | ✅     |
| APP-TABLES-WEBHOOKS-048          | A batch create, the road of the CSV import, fires the create webhook and automation once for every row it writes                                                                                                | ✅     |
| APP-TABLES-WEBHOOKS-049          | A batch update fires the update webhook and automation once for every row it changes                                                                                                                            | ✅     |
| APP-TABLES-WEBHOOKS-050          | A batch delete fires the delete webhook and automation once for every row it removes                                                                                                                            | ✅     |
| APP-TABLES-WEBHOOKS-051          | A record an automation step creates fires the table create webhook and its record-create automation once each                                                                                                   | ✅     |
| APP-TABLES-WEBHOOKS-052          | A record an automation step updates fires the table update webhook and its record-update automation once each                                                                                                   | ✅     |
| APP-TABLES-WEBHOOKS-053          | A record an automation step deletes fires the table delete webhook and its record-delete automation once each                                                                                                   | ✅     |
| APP-TABLES-WEBHOOKS-054          | A webhook receiver that is down never fails a form submission, and its failed delivery is logged                                                                                                                | ✅     |
| APP-TABLES-WEBHOOKS-055          | `sovrium seed` fires neither the table webhooks nor its record automations                                                                                                                                      | ✅     |
| APP-TABLES-WEBHOOKS-056          | Restoring a deleted record fires the table restore webhook and its record-restore automation once each                                                                                                          | ✅     |
| APP-TABLES-WEBHOOKS-057          | A batch restore fires the restore webhook and automation once for every record it brings back                                                                                                                   | ✅     |
| APP-TABLES-WEBHOOKS-058          | A CSV import fires the create webhook and automation once for every row it imports                                                                                                                              | ✅     |
| APP-TABLES-WEBHOOKS-059          | A CSV import into a table declaring `import: { fireEvents: false }` fires neither, while its other write roads still fire                                                                                       | ✅     |
| APP-TABLES-WEBHOOKS-080          | An update that changes only a record's many-to-many links fires the table update webhook and its record-update automation once each, the delivery carrying the count computed from the links as it stands after | ✅     |
| APP-TABLES-WEBHOOKS-REGRESSION-6 | Every road that writes or restores a lead fires the CRM webhook and the logging automation once per row, and seeding fires neither                                                                              | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/tables/webhooks/`
- **E2E Spec**: `specs/tables/table-webhooks/every-road-that-writes-a-record.spec.ts`

---

## US-TABLES-TABLE-WEBHOOKS-008: Durable Webhook Delivery

**As a** developer whose receiver is sometimes down for maintenance,
**I want to** know that a delivery owed for a record is never lost — not to an outage, not to a restart of the server,
**so that** the systems mirroring my tables end up with every record, and can tell a repeated delivery from a new one.

Every delivery is recorded in the same transaction as the record it is about, then attempted in the background right after the write: the write answers as soon as it is saved, without waiting for any receiver, and names the deliveries it recorded in an `X-Sovrium-Delivery-Ids` response header (absent when it recorded none), the same ids each receiver gets in `X-Sovrium-Delivery-Id`. A client that needs the receivers' answers first sends `X-Sovrium-Await-Deliveries: true`: the write then waits for its deliveries to be answered, never longer than one attempt's timeout, and the deliveries still owed go on in the background. When the receiver fails, the webhook's `retry` policy decides when the next attempt runs: a retry due within a few seconds is made at once, a later one is kept and made by a sweep that runs every minute, so a delivery outlives both an outage and a restart. Every attempt of one delivery carries the same `X-Sovrium-Delivery-Id` header and no two deliveries share one, so a receiver that has already processed a delivery can skip it. After `1 + maxAttempts` failed attempts the delivery is given up and logged once as failed. Erasing a user removes the deliveries still owed about her, which are then never sent.

The sweep attempts at most 100 due deliveries at a time and at most 25 of any one webhook, so a backlog owed to one receiver that was down leaves room, in the same sweep, for the deliveries other webhooks owe.

A burst of writes never grows the server's memory without limit: at most 100 deliveries of one webhook wait in the server at a time. A delivery past that bound is not lost and not slowed to the sweep's pace: it stays recorded and due in the outbox, and the server takes it from there as soon as one of that webhook's deliveries ends, so a burst of any size reaches its receiver as fast as the receiver answers. A log line names the webhook, its table and how many deliveries a write left in the outbox. Deliveries are not ordered: up to four of one webhook are attempted at once and a retry comes later, so a receiver that needs an order reads the payload's `timestamp`.

A settled delivery is kept for seven days, then deleted together with its delivery-log row, so the delivery log holds about a week of history and every row in it can still be traced to the delivery behind it — which is how erasing a user finds every row about her. Log rows written before deliveries were recorded this way, which no delivery stands behind, are deleted once they are seven days old.

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                                                                                                                    | Status |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-WEBHOOKS-060          | A delivery that fails while the receiver is down is delivered exactly once by the sweep when the receiver is back                                                                                                            | ✅     |
| APP-TABLES-WEBHOOKS-061          | A delivery kept before a restart is delivered exactly once after it                                                                                                                                                          | ✅     |
| APP-TABLES-WEBHOOKS-062          | Every attempt of a delivery carries the same delivery id header, and no two deliveries share one                                                                                                                             | ✅     |
| APP-TABLES-WEBHOOKS-063          | A kept retry waits as long as the receiver last asked with `Retry-After`, and a sweep before it falls due attempts nothing                                                                                                   | ✅     |
| APP-TABLES-WEBHOOKS-064          | A delivery that fails 1 + maxAttempts times is given up, never attempted again, and logged once as failed                                                                                                                    | ✅     |
| APP-TABLES-WEBHOOKS-065          | Erasing a user removes the deliveries still owed about her, which are never sent, while another user's delivery still is                                                                                                     | ✅     |
| APP-TABLES-WEBHOOKS-066          | A delivery settled more than seven days ago is deleted together with its delivery-log row, a log row older than seven days that no delivery stands behind goes too, and younger ones stay                                    | ✅     |
| APP-TABLES-WEBHOOKS-067          | Erasing a user after her deliveries settled more than seven days ago leaves no delivery-log row of those deliveries, and none carrying her name                                                                              | ✅     |
| APP-TABLES-WEBHOOKS-073          | A write whose receiver hangs answers at once with the record saved, names its delivery in `X-Sovrium-Delivery-Ids`, and the receiver then gets that id; a write no webhook watches names none                                | ✅     |
| APP-TABLES-WEBHOOKS-074          | A write sent with `X-Sovrium-Await-Deliveries: true` answers once its receivers have answered, and against a receiver that never answers it answers after one attempt has timed out, the delivery going on in the background | ✅     |
| APP-TABLES-WEBHOOKS-075          | One sweep attempts at most 25 deliveries of one webhook, so a backlog owed to a receiver that was down leaves room for another webhook due in the same sweep                                                                 | ✅     |
| APP-TABLES-WEBHOOKS-076          | A burst of 110 deliveries to one webhook keeps at most 100 of them waiting in the server, logs the webhook, its table and how many it left in the outbox, and every one is then delivered exactly once                       | ✅     |
| APP-TABLES-WEBHOOKS-077          | A burst of 300 deliveries to one webhook whose receiver answers at once is delivered in full, each exactly once, within 20 seconds and without waiting for the sweep                                                         | ✅     |
| APP-TABLES-WEBHOOKS-REGRESSION-7 | A delivery outlives an outage and a restart, keeps one id, waits what the receiver asks, is given up after its retries, and leaves with an erased user                                                                       | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/tables/webhooks/`
- **E2E Spec**: `specs/tables/table-webhooks/durable-webhook-delivery.spec.ts`

---

## Cross-Feature Dependencies

| Dependency                | Feature                                                               | Impact                                                    |
| ------------------------- | --------------------------------------------------------------------- | --------------------------------------------------------- |
| **Automations**           | `docs/user-stories/as-developer/automations/triggers/record.md`       | Table webhooks expand to record triggers internally       |
| **Webhook Send**          | `docs/user-stories/as-developer/automations/actions/webhook/send.md`  | Table webhooks expand to webhook send actions internally  |
| **Environment Variables** | `docs/user-stories/as-developer/automations/environment-variables.md` | `$env.` references for secrets                            |
| **Table Definitions**     | `docs/user-stories/as-developer/tables/table-definition.md`           | Webhooks reference table fields for payload customization |
| **Retry & Failure**       | `docs/user-stories/as-developer/automations/retry-and-failure.md`     | Retry behavior inherited from automation engine           |

---

## Regression Tests

| Spec ID                          | Workflow                                                                     | Status |
| -------------------------------- | ---------------------------------------------------------------------------- | ------ |
| `APP-TABLES-WEBHOOKS-REGRESSION` | Developer configures table webhooks and they fire correctly on CRUD events   | [ ]    |
| `API-TABLES-WEBHOOKS-REGRESSION` | Developer tests webhooks, views delivery logs, and retries failed deliveries | [ ]    |

---

## Coverage Summary

| User Story                   | Title                       | Spec Count            | Status   |
| ---------------------------- | --------------------------- | --------------------- | -------- |
| US-TABLES-TABLE-WEBHOOKS-001 | Configure Outgoing Webhooks | 10                    | Complete |
| US-TABLES-TABLE-WEBHOOKS-002 | Webhook Authentication      | 11                    | Complete |
| US-TABLES-TABLE-WEBHOOKS-003 | Webhook Retry Policy        | 12                    | Complete |
| US-TABLES-TABLE-WEBHOOKS-004 | Payload Customization       | 10                    | Complete |
| US-TABLES-TABLE-WEBHOOKS-005 | Delivery Logs               | 10                    | Complete |
| US-TABLES-TABLE-WEBHOOKS-006 | Webhook Testing             | 9                     | Complete |
| US-TABLES-TABLE-WEBHOOKS-007 | Every Write Road Fires      | 17 + 1 regression     | Complete |
| US-TABLES-TABLE-WEBHOOKS-008 | Durable Webhook Delivery    | 13 + 1 regression     | Complete |
| **Total**                    |                             | **83 + 4 regression** |          |

### Inspiration

- [Airtable Webhooks API](https://airtable.com/developers/web/api/webhooks-overview) — HMAC signature validation, cursor-based payload retrieval
- [Baserow Webhooks Guide](https://baserow.io/user-docs/webhooks) — Simple table-level configuration, test webhook button, automatic retry
- [NocoDB Webhook v3](https://docs.nocodb.com/automation/webhook/create-webhook) — Simplified event model, custom payload templates, conditional triggers
- [Directus Flows & Triggers](https://directus.io/docs/guides/automate/triggers) — Event hooks, filter/action modes
