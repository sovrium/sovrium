# HTTP Action: declared request options

> **Feature Area**: Automations - HTTP Action
> **Schema**: `src/domain/models/app/automations/actions/http/request.ts`

## US-AUTOMATIONS-ACTIONS-HTTP-REQUEST-OPTIONS: Declared HTTP request options are honoured

**As a** developer,
**I want to** have the `timeout` and `contentType` options I declare on an `http/*` action actually change the request,
**so that** a slow upstream cannot hold a run open for 15 seconds, a form endpoint receives a form payload, and a step after a failed request can tell what went wrong.

### Overview

All six `http/*` operators declare `props.timeout`; four (`request`, `post`, `put`, `patch`) also
declare `props.contentType`. The handler reads both:

- the request is bounded by `timeout`, and by the fixed `HTTP_REQUEST_TIMEOUT_MS` (15 000 ms,
  `src/domain/kernel/time/timeouts.ts`) when the action declares none;
- `contentType` selects how the body is encoded and which `Content-Type` announces it.

The response body is capped at 64 KiB. Past the cap the text cannot be parsed as JSON, so no
structured `body` is exposed, and `response.truncated: true` tells an oversized response from an
endpoint that returned nothing useful.

### Design decisions

**The absent-timeout default is 15 000 ms.**

**`contentType` governs the encoding, not only the header.** Announcing
`application/x-www-form-urlencoded` while still transmitting a JSON body would mislead the receiver:
it is told one thing and sent another. The shorthand maps as `json` → `application/json`
(JSON-stringified, the default), `form` → `application/x-www-form-urlencoded` (object body
URL-encoded), `text` → `text/plain`, `xml` → `application/xml` (string bodies pass through
verbatim). An explicit `Content-Type` header wins over the shorthand.

**Truncation is reported, not prevented.** The 64 KiB cap protects run-history memory, and the envelope says when it applied, via `response.truncated: true`.

### Failures a later step can read

A non-2xx answer fails the step while keeping `response.status`, `response.headers` and
`response.body` on its output, so a step marked `continueOnError: true` can be followed by one that
branches on the status. Every `http/*` operator puts an `error` object on its output when the
request itself fails, beside `response` when there was one:

| `error.code` | When                                                                                                                                                                            |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `timeout`    | No complete answer within `props.timeout`                                                                                                                                       |
| `dns`        | The host name does not resolve                                                                                                                                                  |
| `connection` | The host was found but the connection was refused, reset or closed before an answer                                                                                             |
| `tls`        | The `https` connection could not be secured: an untrusted, expired or mismatched certificate                                                                                    |
| `http`       | An answer arrived with a status outside 2xx; `response` holds it                                                                                                                |
| `blocked`    | Sovrium refused to send the request or follow a redirect: a private, loopback or link-local address, a scheme other than `http`/`https`, a malformed `url`, or a sixth redirect |

`error.message` is the error text the run history records for the step. The step fails: without
`continueOnError` the run stops, with it the run goes on and the steps after it read
`{{steps.<name>.error.code}}`. A failure before any request is attempted — no `url`, or a
`connection` whose credentials cannot be resolved — carries the message only, with no `code`.

**One shape with the `ai/*` actions.** They report a failure as `error: { code, message }` on their
output too, which lets one template read either family. The classification comes from the fetch
error the runtime raises — an aborted request is `timeout`, a failed name lookup is `dns`, a refused
or dropped socket is `connection`, a certificate error is `tls` — and from the outbound guard's own
refusal for `blocked`.

### Configuration

```yaml
automations:
  - name: poll-flaky-partner
    trigger:
      type: cron
      expression: '*/5 * * * *'
    actions:
      - name: fetchStatus
        type: http
        operator: get
        props:
          url: https://partner.example.com/status
          # Give up after 2s rather than holding the run open for 15
          timeout: 2000
```

```yaml
automations:
  - name: submit-legacy-form
    trigger:
      type: webhook
    actions:
      - name: postForm
        type: http
        operator: post
        props:
          url: https://legacy.example.com/submit
          contentType: form
          body:
            name: '{{trigger.data.name}}'
            role: '{{trigger.data.role}}'
```

### Acceptance Criteria

| Spec ID                                                                      | Criterion                                                                                           | Status |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-HTTP-OPTIONS-001                                       | props.timeout bounds the request instead of the fixed 15s default                                   | ✅     |
| APP-AUTOMATION-ACTION-HTTP-OPTIONS-002                                       | props.contentType selects how the body is sent                                                      | ✅     |
| APP-AUTOMATION-ACTION-HTTP-OPTIONS-003                                       | A response body past the 64 KiB cap is reported as truncated                                        | ✅     |
| APP-AUTOMATION-ACTION-HTTP-OPTIONS-004                                       | A request that times out reports `error.code` `timeout`, and with `continueOnError` the run goes on | ✅     |
| APP-AUTOMATION-ACTION-HTTP-OPTIONS-005                                       | A host that does not resolve reports `error.code` `dns`                                             | ✅     |
| APP-AUTOMATION-ACTION-HTTP-OPTIONS-006                                       | A refused connection reports `error.code` `connection`                                              | ✅     |
| APP-AUTOMATION-ACTION-HTTP-OPTIONS-007                                       | A certificate the request does not trust reports `error.code` `tls`                                 | ✅     |
| APP-AUTOMATION-ACTION-HTTP-OPTIONS-008                                       | A non-2xx answer reports `error.code` `http` beside its `response.status`                           | ✅     |
| APP-AUTOMATION-ACTION-HTTP-OPTIONS-009                                       | An address the outbound guard refuses reports `error.code` `blocked`, and nothing is sent           | ✅     |
| Each spec pairs the configuration under test with a control that must keep   |
| working — an un-timed request to the same slow endpoint, a POST declaring no |
| `contentType`, a response under the cap — so a failure isolates the declared |
| option rather than the fixture.                                              |

**A timeout chosen by run data (DEC-466).** `timeout` accepts a literal number only; a templated one
is [US-AUTOMATIONS-ACTIONS-HTTP-TEMPLATED-TIMEOUT](templated-timeout.md), which is planned.

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/http/request.ts`
- **Timeout constant**: `src/domain/kernel/time/timeouts.ts`
- **Handler**: `src/application/use-cases/automations/action-handlers/http.ts`
- **Outbound guard**: `src/infrastructure/egress/guarded-fetch.ts`, `src/infrastructure/egress/validate-outbound-url.ts`
- **Reading the failure from a later step**: [US-AUTOMATIONS-STEP-METADATA](../../step-metadata.md)
