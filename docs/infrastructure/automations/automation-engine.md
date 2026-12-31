# Automation Engine - Trigger/Action Lifecycle

## Overview

The automation engine provides a declarative workflow system for Sovrium apps. Automations consist of triggers (events that start execution) and actions (steps that execute sequentially or in parallel). The engine supports scheduling via croner, templated content via Handlebars, and persistent run tracking for debugging and auditing.

**Packages**: `croner` (cron scheduling), `handlebars` (templates)
**Domain Models**: 66+ files in `src/domain/models/app/automations/`

## Configuration

### Database Tables

| Table                          | Purpose                                                 |
| ------------------------------ | ------------------------------------------------------- |
| `automation_definitions`       | Automation config (triggers, actions, enabled state)    |
| `automation_runs`              | Execution history (status, started_at, completed_at)    |
| `automation_run_steps`         | Per-step execution log (input, output, duration, error) |
| `automation_scheduled_jobs`    | Cron job registry (next_run_at, cron expression)        |
| `automation_delayed_steps`     | Pending delay/wait actions (resume_at)                  |
| `automation_approval_requests` | Pending human approval steps (requested_by, status)     |

### Configuration Files

| File                                                                          | Purpose                |
| ----------------------------------------------------------------------------- | ---------------------- |
| `src/domain/models/app/automations/`                                          | 66+ domain model files |
| `src/application/ports/repositories/automations/automation-repository.ts`     | Definition CRUD port   |
| `src/application/ports/repositories/automations/automation-run-repository.ts` | Run history port       |
| `src/infrastructure/automations/`                                             | Engine implementation  |

> **The row naming src/application/ports/services/automation-engine.ts left this
> table in W8.** That file has never existed and no `AutomationEngine` Context.Tag
> is declared anywhere in `src/`: the engine is reached through the repository
> ports listed above, not through a service port. Caught as a dead path reference;
> confirmed fiction by grepping for the tag.

### Trigger Types

| Trigger              | Description                         | Config                      |
| -------------------- | ----------------------------------- | --------------------------- |
| `record`             | Record created/updated/deleted      | `{ table, event, filter? }` |
| `webhook`            | Incoming HTTP request               | `{ path, method, secret? }` |
| `cron`               | Scheduled execution                 | `{ expression, timezone? }` |
| `form`               | Form submission                     | `{ formId }`                |
| `manual`             | User-initiated                      | `{ requireConfirmation? }`  |
| `auth`               | Auth event (sign-up, sign-in, etc.) | `{ event }`                 |
| `automation-call`    | Called by another automation        | `{ automationId, input? }`  |
| `automation-failure` | Triggered when an automation fails  | `{ automationId? }`         |

### Action Types

| Action          | Description             | Config                             |
| --------------- | ----------------------- | ---------------------------------- |
| `record-create` | Create a record         | `{ table, data }`                  |
| `record-update` | Update a record         | `{ table, filter, data }`          |
| `record-delete` | Delete a record         | `{ table, filter }`                |
| `record-read`   | Read records            | `{ table, filter, limit? }`        |
| `email`         | Send email              | `{ to, subject, body }`            |
| `webhook`       | Outgoing HTTP request   | `{ url, method, headers?, body? }` |
| `http`          | Generic HTTP call       | `{ url, method, headers?, body? }` |
| `ai`            | AI completion/chat      | `{ prompt, systemPrompt? }`        |
| `code`          | Execute sandboxed JS    | `{ code }`                         |
| `delay`         | Wait for duration       | `{ duration, unit }`               |
| `approval`      | Wait for human approval | `{ approvers, message }`           |
| `path`          | Conditional branching   | `{ conditions, default? }`         |
| `loop`          | Iterate over collection | `{ collection, action }`           |

## Usage

### Defining an Automation (App Schema)

```yaml
# app.yaml
automations:
  - name: Welcome Email
    slug: welcome-email
    trigger:
      type: auth
      event: sign-up
    actions:
      - type: email
        to: '{{trigger.user.email}}'
        subject: 'Welcome to {{app.name}}'
        body: 'Hello {{trigger.user.name}}, welcome!'
```

### Effect Service Usage

```typescript
import { Effect } from 'effect'
import { AutomationEngine } from '@/application/ports/services/automation-engine'

const program = Effect.gen(function* () {
  const engine = yield* AutomationEngine

  // Execute an automation manually
  const run = yield* engine.execute('welcome-email', {
    trigger: {
      type: 'manual',
      data: { userId: '123' },
    },
  })

  // Check run status
  const status = yield* engine.getRunStatus(run.id)
  // Returns: { status: 'completed', steps: [...], duration: 1234 }

  // List automation runs
  const runs = yield* engine.listRuns('welcome-email', {
    limit: 10,
    status: 'failed',
  })
})
```

### Cron Scheduling

```typescript
import { Effect } from 'effect'
import { AutomationEngine } from '@/application/ports/services/automation-engine'

// Cron automations are registered on server start
const registerCronJobs = Effect.gen(function* () {
  const engine = yield* AutomationEngine

  // Register all cron-triggered automations
  yield* engine.registerScheduledJobs()
  // Uses croner package for cron expression parsing
  // Stores next_run_at in automation_scheduled_jobs table
})
```

### Conditional Branching (Path Action)

```yaml
actions:
  - type: path
    conditions:
      - when: "{{trigger.record.status}} === 'urgent'"
        actions:
          - type: email
            to: admin@example.com
            subject: 'Urgent: {{trigger.record.title}}'
      - when: "{{trigger.record.status}} === 'normal'"
        actions:
          - type: record-update
            table: tasks
            filter: { id: '{{trigger.record.id}}' }
            data: { assigned_to: 'auto-queue' }
    default:
      - type: record-update
        table: tasks
        data: { status: 'review' }
```

### Execution Lifecycle

```
Trigger Fires
    |
    v
Create Run (automation_runs)
    |
    v
Execute Actions Sequentially
    |
    +-- For each action:
    |     1. Log step start (automation_run_steps)
    |     2. Resolve templates (Handlebars)
    |     3. Execute action
    |     4. Log step result (output, duration, error)
    |     5. If delay/approval: pause, store resume state
    |
    v
Complete Run (update status, duration)
```

## Integration

### Architecture Integration

| Layer              | Usage                     | Pattern                                 |
| ------------------ | ------------------------- | --------------------------------------- |
| **Domain**         | 66+ model files           | Trigger/action schemas, validation      |
| **Application**    | Engine + repository ports | Effect Context.Tag interfaces           |
| **Infrastructure** | Engine implementation     | Croner scheduling, Handlebars templates |
| **Presentation**   | Hono automation routes    | `/api/automations/*` endpoints          |

### Template Engine Integration

Actions support `{{variable}}` syntax via Handlebars. See `@docs/infrastructure/automations/template-engine.md` for the full template reference.

Two contexts differ from what an author expects:

- **A webhook's `trigger.response` template sees the raw envelope.** Write `{{trigger.data.body.name}}` there, where an action writes `{{trigger.data.name}}`: the body is flattened for the actions only (`buildAutomationContext`), and the short form renders empty in the response.
- **A step output that already holds a `result` key gets no `.result` alias.** `{{steps.<name>.result}}` then reads that key, not the whole output. Reserve the name wherever an author chooses the output's keys, as `data/set` does by refusing it.

### AI Service Integration

The `ai` action type uses the AI service port:

```yaml
actions:
  - type: ai
    prompt: 'Classify this support ticket: {{trigger.record.description}}'
    systemPrompt: 'Return one of: bug, feature, question'
    output: classification
  - type: record-update
    table: tickets
    filter: { id: '{{trigger.record.id}}' }
    data: { category: '{{steps.classification.content}}' }
```

### Email Service Integration

The `email` action type uses the email service. See `@docs/infrastructure/email/nodemailer.md`.

## Testing

### Unit Tests

```typescript
import { describe, expect, test } from 'bun:test'
import { Effect, Layer } from 'effect'
import { AutomationEngine } from '@/application/ports/services/automation-engine'

describe('AutomationEngine', () => {
  const MockEngine = Layer.succeed(
    AutomationEngine,
    AutomationEngine.of({
      execute: () =>
        Effect.succeed({
          id: 'run-1',
          status: 'completed',
          steps: [],
          duration: 100,
        }),
      getRunStatus: () => Effect.succeed({ status: 'completed', steps: [], duration: 100 }),
      listRuns: () => Effect.succeed([]),
      registerScheduledJobs: () => Effect.succeed(undefined),
    })
  )

  test('execute returns run result', async () => {
    const program = Effect.gen(function* () {
      const engine = yield* AutomationEngine
      return yield* engine.execute('test-automation', {
        trigger: { type: 'manual', data: {} },
      })
    }).pipe(Effect.provide(MockEngine))

    const result = await Effect.runPromise(program)
    expect(result.status).toBe('completed')
  })
})
```

### E2E Tests

```typescript
import { test, expect } from '@playwright/test'

test('cron automation executes on schedule', async ({ request }) => {
  // Trigger manual execution of a cron automation
  const response = await request.post('/api/automations/daily-report/execute', {
    headers: { Authorization: `Bearer ${adminToken}` },
  })

  expect(response.ok()).toBe(true)
  const run = await response.json()
  expect(run.status).toBe('completed')
  expect(run.steps.length).toBeGreaterThan(0)
})
```

## References

- Croner (cron scheduling): https://github.com/hexagon/croner
- Handlebars (templates): https://handlebarsjs.com/
- Template Engine: `@docs/infrastructure/automations/template-engine.md`
- AI Service: `@docs/infrastructure/ai/ai-service.md`
- Email Service: `@docs/infrastructure/email/nodemailer.md`
- Effect Service Layer: `@docs/infrastructure/framework/effect.md`
