# Automation Templates: Run Data Cannot Rewrite What Surrounds It

> **Feature Area**: Infrastructure - Platform-Wide Security Guarantees
> **Implementation**: `src/infrastructure/templates/template-engine.ts`, `src/application/use-cases/automations/run/step-executor.ts`, `src/application/use-cases/automations/action-handlers/http.ts`, `src/application/use-cases/automations/action-handlers/webhook.ts`, `src/presentation/api/automations/webhook-handler.ts`
> **E2E Specs**: `specs/security/automation-template-injection.spec.ts`
> **Status**: `[x]` Complete. Decisions: DEC-332 (001 to 011), DEC-355 (012 to 014), DEC-353 (015, 016), DEC-2008 (017).

---

## Overview

Every action prop of an automation is a template, and a value from run data — a webhook body, a form submission, a record — lands inside text that has its own grammar: a URL path, a URL query, a JSON document, an HTTP response. The rules below encode each value for the place it lands, so it can never change what surrounds it.

`connection/call` is not affected: its typed path parameters are already percent-encoded one by one (`connection-request.ts`). The address guard (`outbound-ssrf-surfaces.md`) is unaffected and stays the only control on WHICH host is reached; this story is about what is sent to the host the config chose. The email action's own share of the same root cause (recipients, sender, body markup) is in [`../automations/actions/email.md`](../automations/actions/email.md).

---

## US-SECURITY-AUTOMATION-TEMPLATE-INJECTION: A Value From Run Data Stays a Value Where It Lands

**As a** developer whose automations place request, form and record data into URLs, responses and JSON bodies,
**I want to** have each value encoded for the place it lands — one path segment, one query value, one JSON string, text in a response —
**so that** the people who send my app data cannot redirect a call, add a parameter or a key, or serve markup from my domain.

### Rules

1. **A placeholder inside a URL is encoded for its position.** In the path it is one segment (`/`, `?`, `#` and `%` encoded); in the query it is one value (`&`, `=` and `#` encoded too). A value that is a bare `.` or `..` fails the step: no encoding stops a dot segment from climbing, since URL parsers resolve `%2E%2E` as `..`.
2. **A URL that is exactly one template is sent as given** — the pagination `next` link, a URL stored on a record. It is still subject to the address guard.
3. **Values the config already encoded are not encoded twice.** The output of `urlEncode` / `encodeUri` / `encodeUriComponent`, and `$env.` references, are inserted as they are.
4. **`{{urlPath value}}` opts a multi-segment path in.** It keeps the `/` between segments, encodes each segment, and fails the step on a `.` or `..` segment. It is the replacement for configs that interpolate a nested path such as `repos/{{owner}}/{{repo}}/contents/{{path}}`.
5. **A response body is JSON whose bytes carry no markup.** `<`, `>` and `&` are written as `\u003c`, `\u003e`, `\u0026` in the serialised body of `webhook/response` and of `trigger.response`, whatever content type the response declares. The caller's `JSON.parse` reads exactly the value the run produced.
6. **A value inside a body written as JSON text is one JSON string's content.** When the body is a string and the request's content type is JSON (declared, or the `webhook/send` default), each interpolated value is JSON-string-escaped (`"`, `\` and control characters), so it cannot close its string.
7. **An action template an AI client invokes over MCP is filled in the same way.** The tool's arguments are run data like any other: they are encoded for the place they land (rules 1 to 6, and the email action's rules for `body` and the address fields). When an argument cannot be placed safely — a `.` or `..` URL segment, a recipient naming more than one address, a sender — the call returns a JSON-RPC `-32602` (invalid params) error naming the action and the prop, and nothing is sent: no request reaches the URL, no message reaches a mailbox.
8. **A file reference that arrives with run data may only name what the run produced.** The props that take a list of files — `email/send.attachments`, `pdf/merge.inputs` — accept every form when the config writes it. When the list, or one of its items, comes from run data (`'{{trigger.data.files}}'`), each item may only be a `{ step: <name> }` of this run or the key of a temporary file a step of this run wrote. A step that only reads stored files — listing a folder, reading a file's metadata, signing a link — produced no file: neither its name nor any key it returned names a file of this run. A `{ key, bucket }`, `{ asset }`, `{ record }` or `{ url }` item from run data fails the step with an error naming the prop, and nothing is sent or written. The config decides which buckets, assets, records and URLs a run may read; the caller only picks among the files the run made.
9. **A `{ record }` file reference reads the record as the run's writer.** The record is read the way the run's record actions read it: as the person who started a run by hand, through the table's grants, row-level rules and field read audiences. A record that person cannot read — or whose attachment field they may not read — is not found, with the records API's own `Resource not found`, and the file is never sent. A field that is not an attachment field is refused, naming the field.
10. **A reference the configuration writes but run data fills in counts as run data.** `{ asset: '{{trigger.data.template}}' }` or `{ step: '{{trigger.data.step}}' }` has the configuration's shape, but the request chooses what it names, so rule 8 applies to it exactly as if the whole reference had arrived with run data: the asset form is refused, and the step form may only name a step of this run that wrote a file. Whatever fills it in, a `{ step }` reference only ever reads a step that writes files — a step that listed, read or signed stored files is never a source. A reference the configuration writes out in full (`{ asset: templates/badge.svg }`, `{ step: renderBadge }`) keeps every form.
11. **A template reads the fields a value itself holds.** A path names a field of the record, object or list it starts from, one level after another. A name the value does not hold renders empty, exactly as a missing field does, whoever wrote the name: the template, a stored template or run data. A field the value does hold is read whatever its name is. This holds for every way a template reads by name: `{{a.b}}`, `lookup`, `get`, and the tags of an Excel template. What a template reads is always data, never a function.

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                                                                                                              | Status |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-SECURITY-AUTOMATION-INJECTION-001        | A value from run data in a URL path stays one path segment, while a URL that is a single template is sent as given                                                                                                     | ✅     |
| API-SECURITY-AUTOMATION-INJECTION-002        | A value from run data in a URL query stays one parameter value, and a value already passed through `urlEncode` is not encoded twice                                                                                    | ✅     |
| API-SECURITY-AUTOMATION-INJECTION-003        | A value from run data in a `webhook/send` URL path stays one path segment                                                                                                                                              | ✅     |
| API-SECURITY-AUTOMATION-INJECTION-004        | `{{urlPath value}}` keeps the slashes of a multi-segment path from run data, encodes each segment, and fails the step on a `..` segment                                                                                | ✅     |
| API-SECURITY-AUTOMATION-INJECTION-005        | A `webhook/response` body never carries markup on the wire, even when the response declares an HTML content type, and still parses to the same value                                                                   | ✅     |
| API-SECURITY-AUTOMATION-INJECTION-006        | A `trigger.response` body never carries markup on the wire, even when the response declares an HTML content type, and still parses to the same value                                                                   | ✅     |
| API-SECURITY-AUTOMATION-INJECTION-007        | A value from run data inside a body written as JSON text stays one JSON string, so it cannot add or override a key                                                                                                     | ✅     |
| API-SECURITY-AUTOMATION-INJECTION-008        | An argument an AI client passes over MCP to a manual automation that calls an action template stays one path segment in the template's URL path and one value in its URL query                                         | ✅     |
| API-SECURITY-AUTOMATION-INJECTION-009        | An argument an AI client passes over MCP to a manual automation that calls an action template stays one JSON string inside a body written as JSON text, so it cannot add or override a key                             | ✅     |
| API-SECURITY-AUTOMATION-INJECTION-010        | An argument an AI client passes over MCP to a manual automation that calls an email action template is shown as text in the body, so it cannot add a link or markup to the message                                     | ✅     |
| API-SECURITY-AUTOMATION-INJECTION-011        | An argument an AI client passes over MCP to a manual automation that calls an action template, when it cannot be placed safely, fails the run at that step, the tool's result says the run failed, and nothing is sent | ✅     |
| API-SECURITY-AUTOMATION-INJECTION-012        | Attachments from run data naming a bucket file, an asset, a record or a URL fail the step and no message is sent, while a step's own file and its temporary key are still attached                                     | ✅     |
| API-SECURITY-AUTOMATION-INJECTION-013        | A `{ record }` attachment in a run a member started reads the record as that member: a record she cannot read is not found and nothing is sent, and a field that is not an attachment is refused                       | ✅     |
| API-SECURITY-AUTOMATION-INJECTION-014        | A file a step of the run only listed is not a file the run produced: attachments from run data naming it, by key or as that step, fail the step and no message is sent                                                 | ✅     |
| API-SECURITY-AUTOMATION-INJECTION-015        | A file reference whose asset or step is filled in from run data is treated as run data: an asset filled in that way is refused, and nothing is sent or written                                                         | ✅     |
| API-SECURITY-AUTOMATION-INJECTION-016        | A step reference, however it is written, only ever reads a step of the run that wrote a file; naming any other step fails the step and nothing is sent or written                                                      | ✅     |
| API-SECURITY-AUTOMATION-INJECTION-017        | A template reads the fields a value itself holds: a name the value does not hold renders empty, whether the template or run data names it                                                                              | ✅     |
| API-SECURITY-AUTOMATION-INJECTION-REGRESSION | Run data cannot rewrite the URL, the response or the JSON around it, nor choose which stored file a message carries                                                                                                    | ✅     |

### Implementation References

- **Renderer**: `src/infrastructure/templates/template-engine.ts` (one Handlebars instance, `noEscape: true`), port `src/application/ports/services/template-engine.ts`
- **Where props are rendered**: `src/application/use-cases/automations/run/step-executor.ts` (`fillStepProps`) → `src/application/use-cases/automations/resolve-trigger-data.ts` (`resolveTriggerInValue`); whole-string reads in `action-handlers/run-context-resolution.ts`
- **URL sinks**: `action-handlers/http.ts` (every operator's `url`), `action-handlers/webhook.ts` (`handleWebhookSend`)
- **JSON-text sinks**: `action-handlers/http.ts` (`buildPostRequestBody`, `applyContentTypeShorthand`), `action-handlers/action-body-serialization.ts` (`serializeActionBody`)
- **Response sinks**: `action-handlers/webhook.ts` (`handleWebhookResponse`), `src/presentation/api/automations/webhook-handler.ts` (`buildSyncResponse`, `c.json`)
- **Action templates over MCP** (DEC-1741): an action template is not an MCP tool. An AI client reaches a template only through a manual automation that calls it; the tool's arguments are the run's input (`trigger.input`), so the step executor's position-aware pass (`render-action-props.ts`) places them like any run data (`-008` to `-011`).
- **Helper catalogue**: `src/domain/models/app/automations/template.ts` (`ENCODING_HELPERS`, for `urlPath`), `src/infrastructure/templates/handlebars-helpers.ts`
- **File references**: `src/application/use-cases/automations/action-handlers/document/file-ref.ts` (`resolveFileRef`, `fileRefItems`), read by `email.ts` and `pdf-merge.ts`; the writer's read authority in `record-caller-gate.ts` (`writerActorOf`)
- **Already encoded, out of scope**: `action-handlers/connection/request.ts` (typed path and query parameters of `connection/call`)

### Compatibility (ADR-039)

Every config that validates keeps validating: no key is added, removed or renamed. Two runtime outputs follow the rules above:

- **A URL placeholder whose value carries `/` or `?`** (a nested file path, an `owner/repo` pair, a pre-built query string) is one encoded segment. A config that needs several segments uses `{{urlPath value}}`, a `query` object, or a URL that is a single template.
- **Response escaping and JSON-text escaping change no correct output**: a JSON response parses to the same value, and a JSON-text body parses to the same document.

### Related stories

- A template stored in a bucket: [`../automations/templating/helpers.md`](../automations/templating/helpers.md) (criterion 023). An Excel template: [`../automations/actions/document/xlsx-template.md`](../automations/actions/document/xlsx-template.md) (criterion 011).
- The `pdf/merge` share of rule 8: [`../automations/actions/pdf.md`](../automations/actions/pdf.md).
- Recipients, sender and body of `email/send`: [`../automations/actions/email.md`](../automations/actions/email.md).
