# Template Engine - Variable Interpolation for Automations

## Overview

The template engine provides `{{variable}}` interpolation for automation actions using Handlebars. It resolves trigger data, record fields, user information, timestamps, and step outputs into action parameters at execution time. Over 100 built-in helpers are available for string manipulation, date formatting, math operations, and conditional logic.

**Package**: `handlebars`
**Syntax**: `{{variable}}` (Mustache/Handlebars compatible)

## Configuration

### Configuration Files

| File                                              | Purpose          | Key Settings                           |
| ------------------------------------------------- | ---------------- | -------------------------------------- |
| `src/infrastructure/templates/template-engine.ts` | Application port | `TemplateEngine` Context.Tag interface |
| `src/domain/models/app/automations/template.ts`   | Domain model     | Template variable types, validation    |
| `src/infrastructure/templates/`                   | Implementation   | Handlebars setup, custom helpers       |

### Variable Namespaces

| Namespace | Description                | Example                           |
| --------- | -------------------------- | --------------------------------- |
| `trigger` | Trigger event data         | `{{trigger.record.name}}`         |
| `steps`   | Previous step outputs      | `{{steps.step1.content}}`         |
| `user`    | Current user info          | `{{user.name}}`, `{{user.email}}` |
| `app`     | App schema metadata        | `{{app.name}}`, `{{app.slug}}`    |
| `env`     | Environment values         | `{{env.BASE_URL}}`                |
| `record`  | Current record (shorthand) | `{{record.title}}`                |

`now` and `today` are **helpers**, not namespaces. `{{now}}` renders a full ISO
8601 instant and takes no arguments — `{{now "yyyy-MM-dd"}}` silently ignores
the argument and still renders the full instant. To format it, pass it to
`formatDate`: `{{formatDate (now) "yyyy-MM-dd"}}` (see the Date Helpers section
for why the parentheses are load-bearing). `{{today}}` renders a `yyyy-MM-dd`
calendar date and takes an optional **timezone**: `{{today "Asia/Tokyo"}}`.

## Usage

### Effect Service Usage

```typescript
import { Effect } from 'effect'
import { TemplateEngine } from '@/application/ports/services/template-engine'

const program = Effect.gen(function* () {
  const templates = yield* TemplateEngine

  // Render a template string
  const result = yield* templates.render(
    'Hello {{user.name}}, your ticket #{{trigger.record.id}} is {{trigger.record.status}}.',
    {
      user: { name: 'Alice', email: 'alice@example.com' },
      trigger: { record: { id: 42, status: 'open' } },
    }
  )
  // Result: "Hello Alice, your ticket #42 is open."

  // Render an object (all string values are templated)
  const rendered = yield* templates.renderObject(
    {
      to: '{{trigger.record.assignee_email}}',
      subject: '[{{app.name}}] New task: {{trigger.record.title}}',
      body: 'A new task was assigned to you by {{user.name}}.',
    },
    context
  )
})
```

### Template Syntax

#### Basic Variable Access

```handlebars
{{trigger.record.name}}
{{! Direct property access }}
{{trigger.record.tags.[0]}}
{{! Array index access }}
{{steps.aiStep.content}}
{{! Step output access }}
```

#### Conditional Blocks

```handlebars
{{#if trigger.record.urgent}}
  URGENT:
  {{trigger.record.title}}
{{else}}
  {{trigger.record.title}}
{{/if}}
```

#### Iteration

```handlebars
{{#each trigger.records}}
  -
  {{this.name}}
  ({{this.email}})
{{/each}}
```

#### Built-in Helpers (Selection)

**String Helpers**:

| Helper       | Example                                   | Result             |
| ------------ | ----------------------------------------- | ------------------ |
| `uppercase`  | `{{uppercase trigger.record.name}}`       | `ALICE`            |
| `lowercase`  | `{{lowercase trigger.record.status}}`     | `open`             |
| `capitalize` | `{{capitalize trigger.record.name}}`      | `Alice`            |
| `truncate`   | `{{truncate trigger.record.body 100}}`    | First 100 chars    |
| `replace`    | `{{replace trigger.record.slug "-" " "}}` | Dashes to spaces   |
| `trim`       | `{{trim trigger.record.name}}`            | Trimmed whitespace |
| `concat`     | `{{concat "Hello " user.name "!"}}`       | `Hello Alice!`     |
| `slugify`    | `{{slugify trigger.record.title}}`        | `my-title`         |

**Date Helpers**:

| Helper       | Example                                    | Result                    |
| ------------ | ------------------------------------------ | ------------------------- |
| `formatDate` | `{{formatDate (now) "yyyy-MM-dd"}}`        | `2026-04-05`              |
| `addDays`    | `{{addDays (now) 7}}`                      | Instant + 7 days, as ISO  |
| `startOf`    | `{{startOf (now) "day"}}`                  | Midnight today, as ISO    |
| `endOf`      | `{{endOf (now) "month"}}`                  | Last instant of the month |
| `dateDiff`   | `{{dateDiff trigger.record.due_at (now)}}` | Whole days, `a − b`       |
| `today`      | `{{today}}`                                | `2026-04-05`              |

> **Parenthesise zero-argument helpers.** Handlebars invokes a zero-argument
> helper only in _helper position_ (`{{now}}`). Written as an argument or inside
> a subexpression, a bare `now` is a context **path** lookup, resolves to
> nothing, and the whole expression renders as an empty string — silently.
> Always write `(now)` and `(today)` when passing them to another helper:
> `{{formatDate (now) "yyyy-MM-dd"}}`, never `{{formatDate now "yyyy-MM-dd"}}`.

`formatDate` and `parseDate` accept a **closed** set of LDML tokens — `yyyy`
(alias `YYYY`), `MM`, `dd` (alias `DD`), `HH`, `mm`, `ss`, plus the localised
name tokens `MMMM`, `MMM`, `EEEE`, `EEE`. Anything else is an error and renders
`""`, so the moment-style `D`, `h` and `A` do **not** work. Both helpers also
take optional trailing `timezone` and `locale` arguments:
`{{formatDate value "dd MMMM yyyy" "Europe/Paris" "fr-FR"}}`. To emit a literal
letter, quote it: `{{formatDate (now) "dd MMMM 'at' HH:mm"}}`.

**Math Helpers**:

| Helper     | Example                                                     | Result |
| ---------- | ----------------------------------------------------------- | ------ |
| `add`      | `{{add trigger.record.quantity 1}}`                         | `11`   |
| `subtract` | `{{subtract trigger.record.price 10}}`                      | `90`   |
| `multiply` | `{{multiply trigger.record.quantity trigger.record.price}}` | `1000` |
| `round`    | `{{round trigger.record.score 2}}`                          | `3.14` |

**Comparison Helpers**:

| Helper | Example                            | Usage          |
| ------ | ---------------------------------- | -------------- |
| `eq`   | `{{#if (eq status "open")}}`       | Equality check |
| `ne`   | `{{#if (ne status "closed")}}`     | Not equal      |
| `gt`   | `{{#if (gt count 10)}}`            | Greater than   |
| `lt`   | `{{#if (lt count 5)}}`             | Less than      |
| `and`  | `{{#if (and isAdmin isActive)}}`   | Logical AND    |
| `or`   | `{{#if (or isAdmin isModerator)}}` | Logical OR     |

**JSON Helpers**:

| Helper | Example                                         | Result           |
| ------ | ----------------------------------------------- | ---------------- |
| `json` | `{{json trigger.record}}`                       | Serialized JSON  |
| `pick` | `{{json (pick trigger.record "name" "email")}}` | Subset           |
| `omit` | `{{json (omit trigger.record "secret")}}`       | All but the keys |
| `get`  | `{{get trigger.record "address.city"}}`         | Nested lookup    |
| `keys` | `{{join (keys trigger.record) ", "}}`           | Field names      |

### Automation Action Example

```yaml
automations:
  - name: Ticket Notification
    slug: ticket-notification
    trigger:
      type: record
      table: tickets
      event: create
    actions:
      - type: email
        to: '{{trigger.record.assignee_email}}'
        subject: '[{{app.name}}] New ticket: {{trigger.record.title}}'
        body: |
          Hi {{capitalize trigger.record.assignee_name}},

          A new ticket has been assigned to you:

          **Title**: {{trigger.record.title}}
          **Priority**: {{uppercase trigger.record.priority}}
          **Created by**: {{user.name}}
          **Created at**: {{formatDate (now) "MMMM dd, yyyy HH:mm"}}

          {{#if (eq trigger.record.priority "urgent")}}
          This ticket requires immediate attention.
          {{/if}}

          View ticket: {{env.BASE_URL}}/tickets/{{trigger.record.id}}
```

## Integration

### Architecture Integration

| Layer              | Usage                       | Pattern                        |
| ------------------ | --------------------------- | ------------------------------ |
| **Domain**         | Template model + validation | Variable type definitions      |
| **Application**    | `TemplateEngine` port       | Effect Context.Tag interface   |
| **Infrastructure** | Handlebars implementation   | Custom helpers, rendering      |
| **Presentation**   | Not used directly           | Templates rendered server-side |

### Automation Engine Integration

The template engine is invoked by the automation engine before each action step. See `@docs/infrastructure/automations/automation-engine.md`.

### Security

- Template rendering is sandboxed (no access to `process`, `require`, `eval`)
- User input in templates is HTML-escaped by default (use `{{{triple}}}` for raw HTML)
- The `env` namespace exposes only whitelisted environment variables
- The `code` action type runs in a separate sandbox, not via templates

## Testing

### Unit Tests

```typescript
import { describe, expect, test } from 'bun:test'
import { Effect, Layer } from 'effect'
import { TemplateEngine } from '@/application/ports/services/template-engine'

describe('TemplateEngine', () => {
  test('renders simple variable', async () => {
    const program = Effect.gen(function* () {
      const engine = yield* TemplateEngine
      return yield* engine.render('Hello {{name}}', { name: 'Alice' })
    }).pipe(Effect.provide(TemplateEngineLive))

    const result = await Effect.runPromise(program)
    expect(result).toBe('Hello Alice')
  })

  test('renders with helpers', async () => {
    const program = Effect.gen(function* () {
      const engine = yield* TemplateEngine
      return yield* engine.render('{{uppercase name}}', { name: 'alice' })
    }).pipe(Effect.provide(TemplateEngineLive))

    const result = await Effect.runPromise(program)
    expect(result).toBe('ALICE')
  })

  test('renders conditional blocks', async () => {
    const template = '{{#if urgent}}URGENT: {{/if}}{{title}}'
    const program = Effect.gen(function* () {
      const engine = yield* TemplateEngine
      return yield* engine.render(template, { urgent: true, title: 'Bug' })
    }).pipe(Effect.provide(TemplateEngineLive))

    const result = await Effect.runPromise(program)
    expect(result).toBe('URGENT: Bug')
  })
})
```

### E2E Tests

```typescript
import { test, expect } from '@playwright/test'

test('automation action templates resolve correctly', async ({ request }) => {
  // Create a record that triggers an automation with templates
  const response = await request.post('/api/records/tickets', {
    data: {
      title: 'Login broken',
      priority: 'urgent',
      assignee_email: 'dev@example.com',
    },
  })

  expect(response.ok()).toBe(true)

  // Verify the automation ran with resolved templates
  const runs = await request.get('/api/automations/ticket-notification/runs?limit=1')
  const data = await runs.json()
  expect(data[0].steps[0].input.subject).toContain('Login broken')
  expect(data[0].steps[0].input.to).toBe('dev@example.com')
})
```

## References

- Handlebars: https://handlebarsjs.com/
- Handlebars Built-in Helpers: https://handlebarsjs.com/guide/builtin-helpers.html
- Automation Engine: `@docs/infrastructure/automations/automation-engine.md`
- Effect Service Layer: `@docs/infrastructure/framework/effect.md`
