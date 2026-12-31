# HTTP Operator: readPage

> **Feature Area**: Automations - HTTP Action
> **Schema**: `src/domain/models/app/automations/actions/http/read-page.ts`
> **E2E Specs**: `specs/automations/actions/http/read-page.spec.ts`

## US-AUTOMATIONS-ACTIONS-HTTP-READ-PAGE: Read a Web Page as Text

**As a** developer,
**I want to** fetch a web page in a workflow and get its title and readable text,
**so that** an AI step, a template or a record can use what the page says without my writing an HTML scraper, and without the step reaching an address it must not.

### Overview

`http/readPage` fetches `url` and returns the page's text: scripts, styles, `noscript`, `template` and `svg` removed, block elements turned into line breaks, whitespace collapsed, entities decoded (DEC-1399). It reads HTML, XHTML and plain text; it is the reading half of Zapier's Web Parser and what Make's AI web search reads its pages with.

### Configuration

```yaml
automations:
  - name: summarise-announcement
    trigger: { type: webhook, method: POST }
    actions:
      - name: readPost
        type: http
        operator: readPage
        props:
          url: '{{trigger.data.body.link}}'
          maxBytes: 524288
      - name: summarise
        type: ai
        operator: generate
        props:
          prompt: 'Summarise in three lines: {{readPost.text}}'
```

| Prop       | Rule                                                                     |
| ---------- | ------------------------------------------------------------------------ |
| `url`      | A template rendering to an `http` or `https` URL                         |
| `maxBytes` | The largest page read, 1024 to 5242880 bytes; default 1048576 (1 MiB)    |
| `timeout`  | Milliseconds before the request is aborted, 1000 to 60000; default 15000 |

### Step Output

`{ url, status, title, text }`: `url` is the address the page was finally read from after redirects, `status` its status, `title` the page's `<title>` (empty when it has none), `text` its readable text. A plain-text page is its own text.

### Bounds and refusals

- **The outbound guard applies to every hop**: the egress allow-list and proxy; a private, loopback or link-local address refused, which only a host and port listed in `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS` lifts (`SOVRIUM_ALLOW_PRIVATE_OUTBOUND` does not lift it for this step, whose address usually comes from run data; every listed host, the search service's included, is readable by it); at most five redirects, each judged before it is followed; `timeout` one deadline for the whole read, every hop included (DEC-1421 points 8 and 9).
- **The address is rendered for its position** (DEC-1421 point 7): a value from run data inside a written `url` is percent-encoded as one path segment or query value, so it cannot change the scheme, host or port; a `url` that is exactly one template is the address as given.
- **One message for a host it could not reach** (DEC-1421 point 10): a name that does not resolve, an address the private rule refuses and a host refusing the connection fail the step with the same words, naming the host; the egress allow-list's refusal stays its own.
- **What is read**: only `text/html`, `application/xhtml+xml` and `text/plain`; any other type fails the step naming it. A page past `maxBytes` or holding more than 200000 elements fails the step before it is turned into text. A status outside 2xx fails the step naming it.
- **Text, not a value**: a control character in the page is dropped from the text rather than failing the read (a web page's stray control character must not break every read of it); the step never runs the page's scripts and never follows its links.
- **Refusals name the step and the bound or the type**, and never quote the page.
- **Combinations**: each read counts against the run's step ceiling in a loop, under `flow/goto`, through `automation/call`, a script's `context.actions` or an AI agent's tool call; its output against `SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES`. A URL from trigger data is untrusted, which is why the guard judges every hop. In a confidential automation neither the URL nor the text reaches the run's rows. `SOVRIUM_AUTOMATION_DISABLED_ACTIONS=http.readPage` switches it off (DEC-1395).

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                                                                                              | Status |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-HTTP-READ-PAGE-001 | A read step follows a redirect to an article and answers its final URL, its title and its text with the script, style and navigation markup gone and its paragraphs on their own lines | ✅     |
| APP-AUTOMATION-ACTION-HTTP-READ-PAGE-002 | A URL on a private address, and a public page redirecting to one, are refused naming the reason, and the private address is never requested                                            | ✅     |
| APP-AUTOMATION-ACTION-HTTP-READ-PAGE-003 | A PDF answer fails the step naming its type, a page past `maxBytes` fails naming the bound, and a page of more than 200000 elements fails naming that bound                            | ✅     |
| APP-AUTOMATION-ACTION-HTTP-READ-PAGE-004 | A sixth redirect is refused, and a page that never answers is aborted at `timeout`, each failing the step by name                                                                      | ✅     |
| APP-AUTOMATION-ACTION-HTTP-READ-PAGE-005 | A 404 page fails the step naming the status; with `continueOnError` the run goes on and a later step reads the step's status as failed                                                 | ✅     |
| APP-AUTOMATION-ACTION-HTTP-READ-PAGE-006 | A plain-text page is answered as written, and a control character inside an HTML page is dropped from the text rather than failing the read                                            | ✅     |
| APP-AUTOMATION-ACTION-HTTP-READ-PAGE-007 | A page host outside SOVRIUM_EGRESS_ALLOW_HOSTS is refused naming the host before it is requested                                                                                       | ✅     |
| APP-AUTOMATION-ACTION-HTTP-READ-PAGE-008 | A value from run data written after the site's address in `url` is percent-encoded for its position, so the read stays on the written host and never reaches another                   | ✅     |
| APP-AUTOMATION-ACTION-HTTP-READ-PAGE-009 | Under SOVRIUM_ALLOW_PRIVATE_OUTBOUND a read of a loopback host not listed in SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS is refused and never requested, while a listed one is read           | ✅     |
| APP-AUTOMATION-ACTION-HTTP-READ-PAGE-010 | `timeout` bounds the whole read: two redirects each answering within it but together past it fail the step at the timeout                                                              | ✅     |
| APP-AUTOMATION-ACTION-HTTP-READ-PAGE-011 | A host that does not resolve, one the private rule refuses and one refusing the connection fail the step with the same message, naming the host                                        | ✅     |

### Out of Scope

- Rendering a page's scripts: `browser/run` drives a real browser.
- Extracting fields with selectors: an AI `extract` step reads the text.

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/http/read-page.ts`
- **Outbound guard**: the one the `http` steps use (see `request.md`)
- **Decision**: DEC-1399; DEC-1421 points 7 to 10
- **E2E Spec**: `specs/automations/actions/http/read-page.spec.ts`
