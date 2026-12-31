# HTTP Operator: request

> **Feature Area**: Automations - HTTP Action
> **Schema**: `src/domain/models/app/automations/actions/http/request.ts`

## US-AUTOMATIONS-ACTIONS-HTTP-REQUEST: HTTP Action

**As a** developer,
**I want to** configure HTTP actions with the `request` operator,
**so that** automations can send HTTP requests to external APIs and services.

### Overview

The HTTP action enables automations to interact with any HTTP endpoint. It supports all standard HTTP methods, custom headers, request body with template variable substitution, and authentication via connection references or inline headers. This is the universal integration point for connecting Sovrium automations to external services.

### Configuration

```yaml
automations:
  - name: sync-to-crm
    trigger:
      type: record
      table: contacts
      events: [create]
    actions:
      - name: callApi
        type: http
        operator: request
        props:
          url: https://api.example.com/users
          method: POST
          headers:
            Authorization: 'Bearer $env.API_KEY'
            Content-Type: application/json
          body:
            name: '{{trigger.data.name}}'
            email: '{{trigger.data.email}}'
```

### Acceptance Criteria

| Spec ID                                | Criterion                                                                                                                                                                                                                                                                                     | Status |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-HTTP-REQUEST-001 | HTTP action sends requests with template vars in URL/headers/body                                                                                                                                                                                                                             | ✅     |
| APP-AUTOMATION-ACTION-HTTP-REQUEST-002 | HTTP action supports all standard methods (GET/POST/PUT/PATCH/DELETE)                                                                                                                                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-HTTP-REQUEST-003 | HTTP action response (status, headers, body) is accessible by subsequent steps                                                                                                                                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-HTTP-REQUEST-004 | HTTP action supports authentication via connection reference ($env or inline)                                                                                                                                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-HTTP-REQUEST-005 | A request to the app's own `BASE_URL` origin, from an `http` step or from code, is handed to the app in the same process with no name lookup: the target automation runs, the step's output says `dispatch: 'in-process'`, and no log line carries the query string or a header the step sent | ✅     |
| APP-AUTOMATION-ACTION-HTTP-REQUEST-006 | A request to the app's own origin meets every check an outside request meets: a webhook that requires a signature answers an unsigned one `401` and does not run, and the session of the person who started the run is not sent, so a webhook for signed-in people answers it `404`           | ✅     |
| APP-AUTOMATION-ACTION-HTTP-REQUEST-007 | Requests to the app's own origin count toward the call depth: an automation that calls its own webhook runs 10 levels deep and the next call is refused, naming the depth limit                                                                                                               | ✅     |
| APP-AUTOMATION-ACTION-HTTP-REQUEST-008 | Only the exact origin of `BASE_URL` is handed over in-process: a subdomain, another port or scheme, a user name in the address, or a `BASE_URL` with a path is judged by the outbound guard as any other address                                                                              | ✅     |
| APP-AUTOMATION-ACTION-HTTP-REQUEST-009 | An `http` call from code answered outside `2xx` still rejects with its message, and the rejection carries `code: 'http-error'`, the `status`, and the answer's `headers` under lower-case names with `set-cookie` removed                                                                     | ✅     |
| APP-AUTOMATION-ACTION-HTTP-REQUEST-010 | An `http` call from code that the outbound guard refuses rejects with `code` `private-host` (a private, loopback or link-local target) or `insecure-scheme` (not `http` or `https`), with no `status` and no `headers`, and sends nothing                                                     | ✅     |
| APP-AUTOMATION-ACTION-HTTP-REQUEST-011 | An `http` call from code that got no answer rejects with `code` `dns`, `connection` or `timeout`, and no `status`                                                                                                                                                                             | ✅     |
| APP-AUTOMATION-ACTION-HTTP-REQUEST-012 | A record created through the app's own records API by an automation's request counts as an automation write: a record loop through a self-call stops at the record-event depth limit of 4, and the refused create answers `409` with the sentence a `record` step gets, naming the limit      | ✅     |
| APP-AUTOMATION-ACTION-HTTP-REQUEST-013 | A value a webhook reveals to an automation's request to the app's own address reaches the steps that use it, but the calling run's history keeps `***` in its place under whatever name it travels, as the revealing run's own history does                                                   | ✅     |
| APP-AUTOMATION-ACTION-HTTP-REQUEST-014 | What a run records of an answer from the app's own address holds no `set-cookie` header, and every session token that answer issued reads `***` wherever the run's history kept it, while later steps still read the token; an answer from any other address is recorded                      | ✅     |
| APP-AUTOMATION-ACTION-HTTP-REQUEST-015 | Rate limits count an automation's requests to the app's own address per calling automation: once one automation has spent a webhook's budget, another automation's request to it is still admitted                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-HTTP-REQUEST-016 | A run started by an automation's request to the app's own address names the calling run as its `parentRunId`, and the calling run lists it in `childRunIds`; a run started from outside names no parent                                                                                       | ✅     |
| APP-AUTOMATION-ACTION-HTTP-REQUEST-017 | A page an automation requests from the app's own address reads the app's own API in-process too, so it lists the same rows an outside visitor's copy of the page lists                                                                                                                        | ✅     |
| APP-AUTOMATION-ACTION-HTTP-REQUEST-018 | An update made through the app's own records API by an automation's request counts as an automation write: an update loop through a self-call stops at the depth limit of 4, and the refused update answers `409` naming the limit and changes nothing                                        | ✅     |
| APP-AUTOMATION-ACTION-HTTP-REQUEST-019 | A batch create, an upsert or an import made through the app's own records API by an automation's request counts as an automation write: a loop through any of them stops at the depth limit of 4, and the refused request answers `409` naming the limit and writes no row                    | ✅     |
| APP-AUTOMATION-ACTION-HTTP-REQUEST-020 | A run started by an automation's request to the app's own webhook keeps the record-event depth of the run that asked: a loop through a webhook whose `record` step writes into the caller's table stops at the depth limit of 4, the step past it failing and naming the limit                | ✅     |
| APP-AUTOMATION-ACTION-HTTP-REQUEST-021 | No header sets the record-event depth: a person's write that claims to be the app's own request is a person's write, a step whose self-call claims to start a chain still counts one level deeper, and a person may write again at once after a chain stopped                                 | ✅     |
| APP-AUTOMATION-ACTION-HTTP-REQUEST-022 | A run that a sign-up at the app's own address starts is one call level deeper than the request that signed up: an `auth` automation that signs up a guest on every sign-up runs 10 levels deep and the next sign-up is refused, naming the call depth limit                                   | ✅     |
| APP-AUTOMATION-ACTION-HTTP-REQUEST-023 | A run that a sign-up at the app's own address starts keeps the record-event depth of the request that signed up: a loop through a sign-up and an `auth` automation's `record` step stops at the depth limit of 4, the step past it failing and naming the limit                               | ✅     |
| APP-AUTOMATION-ACTION-HTTP-REQUEST-024 | An MCP record tool called over HTTP at the app's own address answers a write refused at the depth limit with HTTP `409`, its JSON-RPC error carrying the sentence, so the step that sent it fails and its run names the limit                                                                 | ✅     |
| APP-AUTOMATION-ACTION-HTTP-REQUEST-025 | A hosted form submitted at the app's own address answers a write refused at the depth limit with `409` and `error: 'record_event_depth_limit'`, its message the sentence a `record` step gets, and stores nothing                                                                             | ✅     |
| APP-AUTOMATION-ACTION-HTTP-REQUEST-026 | A run replayed by a request to the app's own replay route is one call level deeper than the request that replayed it: an automation that replays its own run on every run runs 10 levels deep and the next replay is refused, naming the call depth limit                                     | ✅     |
| APP-AUTOMATION-ACTION-HTTP-REQUEST-027 | A manual start an automation asks for on the app's own trigger route names the asking run as its parent, and the asking run lists it among its children, as a webhook started that way does; a manual start from outside names no parent                                                      | ✅     |
| APP-AUTOMATION-ACTION-HTTP-REQUEST-028 | A replay an automation asks for on the app's own replay route, with trigger data of its own, names the asking run as its parent, and the asking run lists it among its children                                                                                                               | ✅     |
| APP-AUTOMATION-ACTION-HTTP-REQUEST-029 | A write-only value an automation read itself and hands to a run it starts on the app's own origin reaches that run's steps, but reads `***` in that run's trigger data, step records and run history, under whatever name it travels                                                          | ✅     |
| APP-AUTOMATION-ACTION-HTTP-REQUEST-030 | A schedule run an automation asks for on demand on the app's own trigger route names the asking run as its parent, and the asking run lists it among its children; one asked for from outside names no parent                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-HTTP-REQUEST-031 | A write-only value handed to a run started on the app's own origin that waits on an approval reaches the step after the approval, and reads `***` in that run's history while it waits and after it ends                                                                                      | ✅     |

### A request to the app's own origin stays in the process (-005 to -008, -012, -018 to -026)

An automation often hands work to the app itself: a poller posts each item it fetched to the app's
own webhook, a webhook that must answer fast hands the slow part to another. On some hosting
platforms the app's public name resolves, from inside the platform, to a private address, which the
outbound guard refuses.

A request whose address has exactly the scheme, host and port of `BASE_URL` is handed to the app's
own request handler without leaving the process. The guard applies to that host as to any other: the
request simply never goes out. It is not privileged either: it passes every check an outside request
passes (sign-in, signatures, rate and size limits), carries only the headers the step set, and
counts as one level of call depth, so an automation that calls its own webhook stops at the limit of
10 instead of running for ever.

**How far the depth reaches (-007, -012).** The call depth reaches the run a self-call starts through a webhook. The relay in -007 lets its webhook answer at once (`respondImmediately: true`): a webhook that waited for its own self-call would hold its concurrency slot while the run it started queued behind it, and once every slot of the automation (5 by default) was held so, each request would time out and fail before the depth limit was reached. The manual names that symptom and its fixes. A self-call that writes through the records API (-012, DEC-1309, DEC-1419) counts as an automation write, one record-event level deeper than the run that sent it, so the loop stops at the record-event limit of 4 like a `record` step's.

**Every road counts (-012, -018 to -021, DEC-1419).** The in-process mark carries the record-event depth of the calling run beside its call depth. Every route that writes a record reads it there: the single create (-012), the update (-018), and the multi-row routes, batch, upsert and import (-019). Delete and restore, and the batch forms of each, share the single and multi-row roads the criteria above exercise; the form submission (-025) and the MCP record tools (-024) write through the same single-record roads, so they share -012's bound and answer the refusal with `409` too: the form in its own answer vocabulary (`error: 'record_event_depth_limit'`), MCP with the JSON-RPC error inside an HTTP `409`, a status only a request from inside the process can ever receive. A write past the limit is refused with `409` before anything is written, in the sentence a `record` step gets, so the step that sent it fails naming the limit and the run history says so; a `409` is not a transient answer, so no retry policy sends it again. A run a self-call starts directly (a webhook, a manual start, a form's own automations, the `auth` automations a sign-up starts) keeps the caller's record-event depth and is one call level deeper, so a loop through a webhook and a `record` step stops at the same limit (-020), a loop of sign-ups stops at the call depth limit of 10 (-022), a run replayed through the app's own replay route counts the same way, so an automation that replays its own run stops at that limit too (-026; the replaying request's depths, never the original run's, and a replay asked for from outside starts at 0), and a loop through a sign-up and a `record` step stops at the record-event limit (-023). The `auth` automation in -022 declares `concurrency: { limit: 50 }`: each of its runs waits on the sign-up it sends, which waits on the next run, so under the default cap of 5 the chain would queue on itself and time out before reaching either limit. The depth travels on the mark only: no header, query or body sets it, from outside or from a step (-021), and a request from outside the process is always a person's or a machine's write at depth 0. A loop through any other address, another name for the same app included, is not counted: it leaves the process and comes back as an outside request.

The specs boot the app with `BASE_URL=https://app.invalid`. No resolver answers a `.invalid` name, so a target automation that runs at all was reached in-process; no test seam is involved.

**The proxy does not see it.** A request to the app's own origin does not go through the reverse proxy or load balancer in front of the app: it does not appear in that proxy's access log, and no rule of the proxy applies to it.

### What a request to the app's own origin leaves behind (-013 to -017)

A request to the app's own origin is one more caller of the app. These criteria settle what its caller keeps, how it is counted and named, and what a page rendered for it reads.

- **A revealed value stays out of every run history (-013).** A webhook that names write-only fields in `revealWriteOnly` answers their values to the machine it authenticated. When that machine is another automation of the same app, reached in-process, the value still reaches the steps that use it, but the calling run's history masks it, wherever and under whatever name it travels, exactly as it masks what an `automation:call` callee returned. A revealed value appears in no run history, not even the history of the run the reveal was granted to.
- **The app's own session is not kept (-014).** What a run records of an in-process answer holds no `set-cookie` header, and every session token that answer issued (in the cookie, or in the body of a sign-in answer) reads `***` in the history, while later steps can still use it. Any other address is recorded with its cookies. To call the app's own API as a service account, an API key from `$env` is the better road: the history masks it, and nothing is signed in.
- **Counted per automation (-015).** An in-process request has no client address. Rate limits and the other per-caller budgets count it under the automation that made it, never under the machine's own address, which it would share with every other automation and with any client connecting from the machine itself.
- **Named by its parent (-016).** The run an in-process request starts records the calling run as its parent, as a run started by `automation:call` does, so the run history shows which run asked. The admin audit trail does the same for what such a request does there (see the manual trigger, `APP-AUTOMATION-TRIGGER-MANUAL-011`).
- **A page reads its data in-process (-017).** A page rendered for an in-process request reads the app's own API in-process too, as the caller that requested it, so it draws what an outside visitor's copy draws even where the public address cannot be reached from inside.

**A manual start or a replay asked for from inside the app (-027, -028, DEC-1491).** A webhook started by a request to the app's own origin names the asking run as its parent (-016) and shares the asking chain's ledger of write-only values (-013). The manual trigger route and the replay route, reached the same way, keep the depths (DEC-1419), record the asking run at the step that asked, and share its ledger. A start or a replay asked for from outside names no asking run. A schedule run asked for on demand on the trigger route is a manual start like any other here (-030, DEC-1491 point 5).

**A value the asking run read itself (-029, DEC-1511).** The ledger carries what a started run read back to the run that asked, never the other way. The asking run's write-only reads travel with the start as a list of handed values: the started run's records mask them as they mask its own reads, and its steps still use the real values. The list is kept apart from the ledger, so a `revealWriteOnly` answer of the started run may return them to the run that already holds them.

**A handed run that waits (-031, DEC-1511 point 7).** A run that waits on an approval, a long delay or a hold goes on later from what its row stores. The row keeps the handed values usable until the run ends, apart from what any reader is shown: every door that shows the run's trigger data masks them, the segment that goes on is handed the list again, and the finalisation that ends the run stores its trigger data masked and keeps no list. A step after the wait reads a handed value from `{{trigger.…}}`; an earlier step's output that carried one was recorded masked and is restored so. A replay of an ended run runs on its masked data.

### A rejected call from code says why (-009 to -011)

`context.actions.http.*` resolves on a `2xx` answer and rejects otherwise. The rejection carries a `message` and a `code`, plus `status` and `headers` when an answer arrived, so a retry loop can read a `Retry-After` and an operator can tell a refusal of the outbound guard from a network failure. `code` is `http-error` (an answer outside `2xx`), `private-host`, `insecure-scheme` or `blocked-host` (the guard refused the address), or `timeout`, `dns`, `connection` or `tls` (no answer). `headers` uses lower-case names and never holds `set-cookie`. A configured step's own output has its own `error.code` ([request-options.md](request-options.md)). The specs live with the other calls from code, in `specs/automations/actions/code.spec.ts`.

### A connection's credential stays on its service

A step that names a `connection` sends the credential only to that connection's origin (its `baseUrl`, or an origin it lists in `allowedOrigins`). The step's host must be fixed by the config, written out or read whole from `$env.VAR`, with templates only in the path or query. The rules, their load-time and run-time messages and their acceptance criteria are in [HTTP & Webhook Actions with Connections](../../connections/action-auth.md#a-credential-is-bound-to-its-services-origin).

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/http/request.ts`
- **Index**: `src/domain/models/app/automations/actions/http/index.ts`
