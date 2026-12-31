# HTTP Operator: search

> **Feature Area**: Automations - HTTP Action
> **Schema**: `src/domain/models/app/automations/actions/http/search.ts`
> **E2E Specs**: `specs/automations/actions/http/search.spec.ts`

## US-AUTOMATIONS-ACTIONS-HTTP-SEARCH: Search the Web Through the Operator's Search Service

**As a** developer,
**I want to** search the web from a workflow step and get back titles, links and snippets,
**so that** an automation can look a company up, find a page to read or give an AI step fresh results, without my app depending on a search vendor.

### Overview

`http/search` sends a query to the search service the operator names in `SOVRIUM_SEARCH_URL`: a SearXNG-compatible endpoint, the open-source metasearch engine an operator runs beside Sovrium or chooses (DEC-1399). The step asks `GET <SOVRIUM_SEARCH_URL>/search?q=<query>&format=json` and returns the service's results, normalised and bounded.

### Competitive Context

Zapier's Web Parser and Make's AI web search search inside a workflow, through the vendor's own search. Sovrium has no built-in search vendor: like SMTP for mail and the AI provider, the search service is the host's, so search stays where the operator decides.

### Configuration

```yaml
automations:
  - name: research-new-lead
    trigger: { type: record, table: leads, event: create }
    actions:
      - name: findCompany
        type: http
        operator: search
        props:
          query: '{{trigger.record.company}} official site'
          limit: 3
          language: en
```

| Prop       | Rule                                                                                 |
| ---------- | ------------------------------------------------------------------------------------ |
| `query`    | A template rendering to 1 to 400 characters; a control character fails the step      |
| `limit`    | How many results to keep, 1 to 20; default 5                                         |
| `language` | A language tag passed to the service (`en`, `fr-FR`); omitted, the service's default |

### Step Output

`{ results, count }`: `results` is a list of `{ title, url, snippet }`, at most `limit`, in the service's order. A result whose `url` is not `http` or `https` is dropped; a title is cut at 300 characters and a snippet at 1000; any other field the service sends is ignored.

### Bounds and refusals

- **The service** is reached through the outbound guard like an `http` step: the egress allow-list (`SOVRIUM_EGRESS_ALLOW_HOSTS`) and proxy (`SOVRIUM_EGRESS_PROXY`), and the private-address rule, which `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS` lifts for a service on the same host. It is aborted after 10 seconds. Its answer is read up to 1 MiB; a longer one, one that is not JSON, or a status outside 2xx fails the step, naming the bound or the status.
- **Unset `SOVRIUM_SEARCH_URL`** fails the step naming the variable; a value that is not an `http` or `https` URL without a query refuses the boot, naming it.
- **Refusals name the step and the bound** (`query is 412 characters, more than 400`), never the query.
- **Combinations**: each search counts against the run's `SOVRIUM_AUTOMATION_MAX_RUN_STEPS` in a loop, under `flow/goto`, through `automation/call` or a script's `context.actions`; its output against `SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES`. In a confidential automation neither the query nor the results reach the run's rows. `SOVRIUM_AUTOMATION_DISABLED_ACTIONS=http.search` switches it off (DEC-1395).

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                                                      | Status |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-AUTOMATION-ACTION-HTTP-SEARCH-001 | A search step sends the rendered query to the operator's service as `q` with `format=json` and answers its first `limit` results as title, url and snippet                     | ✅     |
| APP-AUTOMATION-ACTION-HTTP-SEARCH-002 | A result whose URL is not http or https is dropped, an over-long title and snippet are cut, and a field the service adds, `__proto__` included, is not carried into the output | ✅     |
| APP-AUTOMATION-ACTION-HTTP-SEARCH-003 | With no service configured the step fails naming SOVRIUM_SEARCH_URL, and a value that is not an http or https URL refuses to start naming the variable                         | ✅     |
| APP-AUTOMATION-ACTION-HTTP-SEARCH-004 | An empty query, one past 400 characters and one holding a control character fail the step naming the bound, without quoting the query, and the service receives nothing        | ✅     |
| APP-AUTOMATION-ACTION-HTTP-SEARCH-005 | A service answer past 1 MiB, one that is not JSON and a status outside 2xx each fail the step naming the bound or the status                                                   | ✅     |
| APP-AUTOMATION-ACTION-HTTP-SEARCH-006 | A service host outside SOVRIUM_EGRESS_ALLOW_HOSTS is refused naming the host and receives nothing                                                                              | ✅     |
| APP-AUTOMATION-ACTION-HTTP-SEARCH-007 | Searching each company of a list in a loop in a confidential automation answers every search, while neither the queries nor the results reach the run's rows                   | ✅     |

### Out of Scope

- A built-in search vendor, or a vendor's search API (DEC-1324).
- Image, news or video search: the service's categories are not exposed.

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/http/search.ts`
- **Environment**: `src/domain/models/process-env/search-service.ts`
- **Outbound guard**: the one the `http` steps use (see `request.md`)
- **Decision**: DEC-1399
- **E2E Spec**: `specs/automations/actions/http/search.spec.ts`

### Inspiration Sources

- SearXNG's JSON search API (`/search?format=json`)
- Zapier Web Parser, Make's AI web search
