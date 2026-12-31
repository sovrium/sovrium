# HTTP Action: JSON-parsed Response Body

> **Feature Area**: Automations - HTTP Action
> **Schema**: `src/domain/models/app/automations/actions/http/index.ts`

## US-AUTOMATIONS-ACTIONS-HTTP-RESPONSE-BODY: Read a JSON field of an HTTP response in a later step

**As a** developer building an automation that calls a JSON API,
**I want to** have the HTTP action expose its response body as a parsed object,
**so that** a later step can read a single field of the response (e.g. an `id`
or a `url`) via `{{steps.<name>.body.<key>}}` instead of receiving the whole
response as one opaque string.

### Behavior

When an `http/*` action (`get`, `post`, `put`, `patch`, `delete`, `request`)
receives a response whose `Content-Type` is JSON (or whose body parses as
JSON), the action exposes a **structured, JSON-parsed `body`** in its output:

- `{{steps.<name>.body.<key>}}` resolves a top-level field of the JSON response.
- `{{steps.<name>.body.<a>.<b>}}` resolves a nested field.
- The **raw response text** is available at `{{steps.<name>.response.body}}`, for string bodies and non-JSON payloads.

When the response is NOT JSON (e.g. `text/plain`, or a body that fails to parse), the parsed `body`
is absent and `{{steps.<name>.response.body}}` carries the raw text.

### Why

"Call an API, then use a field of the response" is a common pattern: capture a created resource's `id` or `url`, chain a second request, write a returned value into a record. The parsed `body` makes it declarative, with no `code` step to parse the text by hand.

### Configuration

```yaml
automations:
  - name: create-then-store
    trigger:
      type: webhook
      method: POST
    actions:
      - name: createRemote
        type: http
        operator: post
        props:
          url: https://api.example.com/resources
          body:
            name: '{{trigger.data.name}}'
      - name: storeId
        type: record
        operator: create
        props:
          table: links
          data:
            # Reads the `url` FIELD of the JSON response — only possible with
            # the parsed-body contract.
            created_url: '{{steps.createRemote.body.url}}'
```

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                | Status |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-HTTP-RESPONSE-BODY-001 | A top-level field of an http/post JSON response is readable by a later step via `{{steps.X.body.<key>}}` | ✅     |
| APP-AUTOMATION-ACTION-HTTP-RESPONSE-BODY-002 | A nested field of an http/get JSON response is readable via `{{steps.X.body.<a>.<b>}}`                   | ✅     |
| APP-AUTOMATION-ACTION-HTTP-RESPONSE-BODY-003 | The raw response text remains available at `{{steps.X.response.body}}` (back-compat)                     | ✅     |

### Implementation References

- **Action handler**: `src/application/use-cases/automations/action-handlers/http.ts` (`performHttpWithResponseOutput` builds the `output.response` envelope)
- **Step output exposure / templating**: `src/application/use-cases/automations/run/step-executor.ts` (`foldStepOutput`, `buildStepsResultView`), `src/application/use-cases/automations/resolve-trigger-data.ts` (`lookupPath` dotted-path resolution)
- **E2E spec**: `specs/automations/actions/http/response-body.spec.ts`
