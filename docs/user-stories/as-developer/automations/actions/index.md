# Action Types Overview

> **Feature Area**: Automations - Action Types
> **Schema**: `src/domain/models/app/automations/actions/`

## Action Type Index

Every action follows the pattern: `name` + `type` + `operator` + `props` (type-specific fields nested in props).

| Type         | Operators                                                                                                  | Description                                    | User Story                                                                                                                        |
| ------------ | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `code`       | `run`                                                                                                      | Execute TypeScript code                        | [code.md](code.md)                                                                                                                |
| `http`       | `request`, `get`, `post`, `put`, `delete`, `patch`                                                         | Send HTTP request                              | [http/index.md](http/index.md)                                                                                                    |
| `record`     | `create`, `read`, `update`, `delete`, `upsert`, `batchCreate`, `batchUpdate`, `batchDelete`, `batchUpsert` | CRUD + batch ops on app tables                 | [record/index.md](record/index.md)                                                                                                |
| `filter`     | `continue`                                                                                                 | Conditional continue/stop                      | [filter.md](filter.md)                                                                                                            |
| `path`       | `branch`                                                                                                   | Split into conditional branches                | [path.md](path.md)                                                                                                                |
| `loop`       | `each`                                                                                                     | Iterate over array                             | [loop.md](loop.md)                                                                                                                |
| `email`      | `send`                                                                                                     | Send email via SMTP                            | [email.md](email.md)                                                                                                              |
| `email`      | `send` (`template`, `attachments`)                                                                         | Templated body, plain-text part, attachments   | [email-template-attachments.md](email-template-attachments.md)                                                                    |
| `auth`       | `createUser`, `inviteUser`, `assignRole`, `banUser`, `unbanUser`                                           | User management                                | [auth/index.md](auth/index.md)                                                                                                    |
| `analytics`  | `track`                                                                                                    | Track custom events                            | [analytics.md](analytics.md)                                                                                                      |
| `webhook`    | `send`, `response`                                                                                         | Outgoing webhook or construct response         | [webhook.md](webhook.md)                                                                                                          |
| `data`       | `set`, `aggregate`, `sort`, `limit`, `deduplicate`, `merge`, `split`, `compare`, `lookup`                  | Data transformation primitives                 | [data.md](data.md)                                                                                                                |
| `state`      | `get`, `set`, `increment`, `delete`, `list`                                                                | Cross-run key-value state                      | [state.md](state.md)                                                                                                              |
| `digest`     | `collect`, `release`                                                                                       | Cross-run data accumulator                     | [digest.md](digest.md)                                                                                                            |
| `crypto`     | `hash`, `hmac`, `sign`, `verify`                                                                           | Hashing, HMAC and Ed25519 signatures           | [crypto.md](crypto.md), [crypto-sign-verify.md](crypto-sign-verify.md)                                                            |
| `date`       | `format`, `parse`, `add`, `subtract`, `diff`, `startOf`, `endOf`, `now`                                    | Timezone/locale-aware date operations          | [date.md](date.md)                                                                                                                |
| `calendar`   | `importIcs`                                                                                                | Upsert an iCalendar feed into a table          | [calendar/index.md](calendar/index.md)                                                                                            |
| `flow`       | `stop`                                                                                                     | Workflow execution control                     | [flow.md](flow.md)                                                                                                                |
| `delay`      | `wait`, `webhook`                                                                                          | Pause execution for duration/datetime/callback | [delay.md](delay.md)                                                                                                              |
| `automation` | `call`                                                                                                     | Invoke another automation as a step            | [automation/index.md](automation/index.md)                                                                                        |
| `ai`         | `generate`, `classify`, `extract`, `agent`                                                                 | AI/LLM-powered operations                      | [ai.md](ai.md)                                                                                                                    |
| `approval`   | `request`                                                                                                  | Human-in-the-loop approval workflow            | [approval.md](approval.md)                                                                                                        |
| `browser`    | `run`, `agent`                                                                                             | Drive a site with no API, by steps or an agent | [browser.md](browser.md), [self-heal](browser/self-heal.md), [agent](browser/agent.md), [agent secrets](browser/agent-secrets.md) |
| `file`       | `upload`, `download`, `copy`, `move`, `list`, `signUrl`, `generateCsv`, `parseCsv`, `compress`, …          | Storage, parsing and conversion                | [file.md](file.md)                                                                                                                |
| `document`   | `generatePdf`, `generateImage`, `generateDocx`, `generateXlsx`                                             | Generate a document from a template and data   | [document.md](document.md)                                                                                                        |
| `pdf`        | `merge`                                                                                                    | Manipulate existing PDFs                       | [pdf.md](pdf.md)                                                                                                                  |
| `sovrium`    | `validateConfig`                                                                                           | Operators addressing the engine itself         | [sovrium.md](sovrium.md)                                                                                                          |
| `instance`   | `status`, `start`, `stop`, `restart`, `apply`, `rollback`, `remove`, `health`, `logs`, `backup`, `restore` | Supervise other Sovrium apps on the host       | [instance.md](instance.md)                                                                                                        |
| `app`        | `seed`                                                                                                     | Seed the app's own data, or reset the app      | [app.md](app.md)                                                                                                                  |
| `ref`        | _(none)_                                                                                                   | Reference to action template                   | See [US-AUTOMATIONS-ACTIONS-002](#us-automations-actions-002-reusable-action-templates) below                                     |

---

## Cross-Cutting Concerns

The following features apply to ALL action types and are defined in the base action schema.

## US-AUTOMATIONS-ACTIONS-001: Cross-Cutting Action Features

**As a** developer,
**I want to** configure retry, error handling, and template resolution on any action,
**so that** automations handle failures gracefully and data flows between steps consistently.

### Template Type Helpers

| Helper                          | Result      | Example                                                   |
| ------------------------------- | ----------- | --------------------------------------------------------- |
| `{{json step.data}}`            | JSON object | `body: { metadata: "{{json trigger.data.meta}}" }`        |
| `{{number step.amount}}`        | Number      | `body: { total: "{{number trigger.data.price}}" }`        |
| `{{boolean step.active}}`       | Boolean     | `body: { active: "{{boolean trigger.data.flag}}" }`       |
| `{{currentDateTime}}`           | ISO string  | `data: { processedAt: "{{currentDateTime}}" }`            |
| `{{regex step.text "pattern"}}` | String      | `data: { id: '{{regex trigger.data.ref "ORD-(\\d+)"}}' }` |

### Acceptance Criteria

| Spec ID                          | Criterion                                                                       | Status |
| -------------------------------- | ------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-COMMON-001 | Per-action retry config overrides automation-level                              | ✅     |
| APP-AUTOMATION-ACTION-COMMON-002 | continueOnError allows workflow to proceed after failure                        | ✅     |
| APP-AUTOMATION-ACTION-COMMON-003 | Template variables {{stepName.property}} resolve between steps                  | ✅     |
| APP-AUTOMATION-ACTION-COMMON-004 | Template type helpers (json/number/boolean/currentDateTime/regex) coerce values | ✅     |

### Implementation References

- **Base Action**: `src/domain/models/app/automations/actions/base.ts`
- **Ref**: `src/domain/models/app/automations/actions/ref.ts`
- **Conditions**: `src/domain/models/app/automations/conditions.ts`
- **Template**: `src/domain/models/app/automations/template.ts`

---

## US-AUTOMATIONS-ACTIONS-002: Reusable Action Templates

**As a** developer,
**I want to** define reusable action templates at the top level,
**so that** I can reference preconfigured actions across multiple automations via `$ref`.

### Configuration

```yaml
actions:
  - name: notify-admin
    action:
      type: email
      operator: send
      props:
        to: admin@example.com
        subject: 'Alert'
        body: 'Something happened'
  - name: log-event
    action:
      type: analytics
      operator: track
      props:
        event: 'system-event'
        properties:
          source: automation
```

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                                                                   | Status |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-TEMPLATE-001 | Top-level actions array defines reusable action templates                                                                                                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-TEMPLATE-002 | Action template name must be unique across all templates                                                                                                                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-TEMPLATE-003 | Action template embeds a full action configuration                                                                                                                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-TEMPLATE-004 | Action templates can be referenced in automations via $ref                                                                                                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-TEMPLATE-005 | Action templates that reach each other through `$ref` are refused by `sovrium validate` and at start, naming the templates of the cycle and asking for one of the `$ref` steps to be removed; with the cycle broken the app starts and runs | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/actions/index.ts`
