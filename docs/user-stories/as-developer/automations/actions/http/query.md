# HTTP Action: Encoded Query Parameters

> **Feature Area**: Automations - HTTP Action
> **Schema**: `src/domain/models/app/automations/actions/http/query.ts` (`props.query` on every `http/*` operator)
> **E2E Specs**: `specs/automations/actions/http/query.spec.ts`
> **Decision**: `docs/user-stories/decisions.md` DEC-158

## US-AUTOMATIONS-ACTIONS-HTTP-QUERY: Pass Query Parameters as Values, Not as Text Glued Into the URL

**As a** developer calling a search or list endpoint from an automation,
**I want to** give the query parameters as an object and have Sovrium encode each value,
**so that** an email with a `+`, a company name with an `&` or a search with spaces reaches the API exactly as it was typed, instead of silently changing the request.

### Overview

`url` is a template: a value interpolated into it is inserted as it is. That is right for the parts of an address the developer writes, and wrong for data. `?email={{trigger.data.email}}` sends `claire+test@atelier.example` as `claire test@atelier.example` (a `+` in a query string is a space), and `?company={{record.name}}` for `Dupont & Fils` sends a second, empty parameter named ` Fils`. Neither fails: the API answers, about something else.

Every `http/*` operator takes a `query` object. Its values are resolved first — templates, `$env` — and then percent-encoded one by one and appended to the `url`, after any query the `url` already carries.

```yaml
- name: findLead
  type: http
  operator: get
  props:
    url: https://api.lemlist.com/api/leads
    connection: lemlist
    query:
      email: '{{trigger.data.email}}'
      campaignId: $env.LEMLIST_CAMPAIGN_ID
      limit: 50
      status: [interested, contacted]
```

| Value                  | Sent as                                                                         |
| ---------------------- | ------------------------------------------------------------------------------- |
| a string or a template | its resolved text, percent-encoded (`claire%2Btest%40atelier.example`)          |
| a number or a boolean  | its literal text (`limit=50`, `archived=false`)                                 |
| an array               | the key repeated once per item, in order (`status=interested&status=contacted`) |

A nested object has no single encoding across APIs (`filter[status]=`, `filter.status=`, JSON…) and is refused when the config loads; write the key the API expects as a flat name. For a value that belongs in the **path**, `{{urlEncode value}}` encodes it in place.

### Acceptance Criteria

| Spec ID                                     | Criterion                                                                                                        | Status |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-HTTP-QUERY-001        | A templated query value holding `+`, `@`, `&` and spaces reaches the API percent-encoded and decodes back intact | ✅     |
| APP-AUTOMATION-ACTION-HTTP-QUERY-002        | Query parameters are appended after those already in the url                                                     | ✅     |
| APP-AUTOMATION-ACTION-HTTP-QUERY-003        | An array value repeats its key once per item, and numbers and booleans are sent as their literal text            | ✅     |
| APP-AUTOMATION-ACTION-HTTP-QUERY-004        | A `post` action sends its query parameters on the url and its body unchanged                                     | ✅     |
| APP-AUTOMATION-ACTION-HTTP-QUERY-REGRESSION | An automation can call a search endpoint with encoded query parameters                                           | ✅     |

### E2E Spec File

- `specs/automations/actions/http/query.spec.ts`

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/http/query.ts` — `HttpQuerySchema`, a record of string / number / boolean values or arrays of them, on the six `http/*` operators.
- **Runtime**: the HTTP action handler resolves each value, encodes it with the same routine the connection operations use for their query parameters, and appends it to the resolved `url` before the outbound-address guard runs.
