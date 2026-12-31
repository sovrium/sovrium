# Rate Limiting

> **Feature Area**: Tables - API Protection
> **Schema**: `src/domain/models/app/tables/`
> **API Routes**: All `/api/tables/*` endpoints
> **E2E Specs**: `specs/tables/rate-limiting.spec.ts`

---

## Overview

Sovrium implements rate limiting to protect API endpoints from abuse and ensure fair usage. Each caller — a visitor by address, a signed-in person by user, a script by its API key — has a read budget and a write budget per window, using a sliding window. The window, the signed-in read ceiling and the write budget are set by the operator through environment variables.

---

## US-TABLES-RATE-LIMITING: Table Endpoint Rate Limiting

**As a** developer,
**I want to** configure rate limits for table API endpoints,
**so that** I can protect my application from abuse and ensure fair usage.

### Configuration

Rate limits are set by the operator through environment variables, never in the app's configuration: `RATE_LIMIT_WINDOW_SECONDS`, `RATE_LIMIT_READS`, `RATE_LIMIT_WRITES` and `API_IP_RATE_LIMIT` (see "Setting the budgets" below).

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                                                                                                                                                                              | Status |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| API-TABLES-RATE-001                | A visitor who is not signed in is refused with 429 after 100 requests for the tables list in a window                                                                                                                                                                                                                                                  | ✅     |
| API-TABLES-RATE-002                | A visitor who is not signed in is refused with 429 after 100 record reads in a window                                                                                                                                                                                                                                                                  | ✅     |
| API-TABLES-RATE-003                | A caller is refused with 429 once they have spent the write budget set by `RATE_LIMIT_WRITES` (120 a window by default)                                                                                                                                                                                                                                | ✅     |
| API-TABLES-RATE-004                | A spent read budget is available again once the window expires                                                                                                                                                                                                                                                                                         | ✅     |
| API-TABLES-RATE-005                | Includes Retry-After header in 429 response                                                                                                                                                                                                                                                                                                            | ✅     |
| API-TABLES-RATE-006                | A signed-in caller is counted by their user: two users signed in from the same IP address each get their own read budget                                                                                                                                                                                                                               | ✅     |
| API-TABLES-RATE-007                | Callers who are not signed in are counted by IP address: visitors from one address share its read budget                                                                                                                                                                                                                                               | ✅     |
| API-TABLES-RATE-008                | Anonymous traffic that spends an IP address's budget does not refuse a signed-in user reading from that address                                                                                                                                                                                                                                        | ✅     |
| API-TABLES-RATE-009                | A KPI, a list or a table whose record read is refused with 429, by its own GET or by the batch it shares, says, in words and at once, that it was rate limited and offers a Retry that loads its data, instead of waiting on its loading state, rendering empty or printing the raw response; the page announces the refusal once, not once per widget | ✅     |
| API-TABLES-RATE-REGRESSION         | Rate limiting protects all table endpoints                                                                                                                                                                                                                                                                                                             | ✅     |
| API-TABLES-RATE-REGRESSION-2       | Colleagues behind one address keep their own budgets, and a rate-limited dashboard says so                                                                                                                                                                                                                                                             | ✅     |
| API-TABLES-RATE-010                | An update and a delete of a record draw on the same write budget as a create, and are refused with `Retry-After` once it is spent; reading keeps a budget of its own                                                                                                                                                                                   | ✅     |
| API-TABLES-RATE-011                | A page form whose delete is refused for rate limit sends the browser back to a page of the site that says so, never to a raw API answer                                                                                                                                                                                                                | ✅     |
| API-TABLES-RATE-012                | A batch request counts as one write, whatever the number of records it carries                                                                                                                                                                                                                                                                         | ✅     |
| API-TABLES-RATE-013                | A signed-in person reads well past the anonymous budget of 100 without being refused                                                                                                                                                                                                                                                                   | ✅     |
| API-TABLES-RATE-014                | A signed-in person is refused once they reach the read ceiling set by `RATE_LIMIT_READS` (600 a window by default), and may still write                                                                                                                                                                                                                | ✅     |
| API-TABLES-RATE-015                | Each API key has its own budget of 300 requests a window, reads and writes together, apart from its owner and her other keys                                                                                                                                                                                                                           | ✅     |
| API-TABLES-RATE-016                | An API key sent beside a session cookie draws on the key budget of 300, not on the session budget                                                                                                                                                                                                                                                      | ✅     |
| API-TABLES-RATE-017                | A rate-limited KPI's Retry asks again through one batch of reads carrying its figure's read, never as a GET of it, and reloads only that KPI                                                                                                                                                                                                           | ✅     |
| API-TABLES-RATE-018                | Once the wait a refused read names has passed, the page asks again on its own, once, in one batch carrying the reads of the widgets still rate limited, and they show their data without a click; meanwhile each shows that it was rate limited                                                                                                        | ✅     |
| API-TABLES-RATE-PENDING-REGRESSION | Every record write shares one configurable budget, a person reads freely up to a configurable ceiling, each API key has its own budget, and a refused page form lands on a page                                                                                                                                                                        | [ ]    |

### The budgets, by who is calling

Per caller and per `RATE_LIMIT_WINDOW_SECONDS` window (60 seconds by default):

| Caller                                         | Counted by | Reads                                                            | Writes (`POST`, `PATCH`, `PUT`, `DELETE`) |
| ---------------------------------------------- | ---------- | ---------------------------------------------------------------- | ----------------------------------------- |
| A visitor who is not signed in                 | address    | 100                                                              | `RATE_LIMIT_WRITES`, 120 by default       |
| A signed-in person                             | user       | `RATE_LIMIT_READS`, 600 by default                               | `RATE_LIMIT_WRITES`, 120 by default       |
| A script holding an API key (`x-api-key` only) | key        | 300, reads and writes together                                   | (counted with its reads)                  |
| Any caller, before the session is known        | address    | `API_IP_RATE_LIMIT`, 1200 by default, every API request together |                                           |

The tables list and the record endpoints keep separate read budgets. A batch request is one write. The MCP endpoint keeps its own per-credential budget.

### Who shares a budget (`-006` to `-008`)

A signed-in caller is counted by their user, so colleagues who reach the app through one address, or through a reverse proxy that forwards one address, each keep a budget of their own. A caller who is not signed in is counted by IP address, since nothing else tells two visitors apart. The per-table limit on anonymous record creation applies on top.

### A person reads freely; a stolen session does not (`-013`, `-014`)

The 100-read budget applies only to visitors who are not signed in. A signed-in person reads up to a ceiling of 600 a window, set by `RATE_LIMIT_READS` — a figure no one reaches through the pages, there to slow and surface a stolen session scraping a base.

### An API key has its own budget (`-015`)

A script holding an API key is counted by the key, not by its owner: 300 requests a window, about five a second, reads and writes together. A sync script that spends its budget refuses neither its owner's browser nor her other keys. A request is counted by its key when the key is its only credential.

### What a rate-limited widget shows (`-009`, `-017`, `-018`)

A widget whose read is rate limited says so in words, straight away, keeps any rows it already showed, and offers a Retry that reloads only its own data.

When a reader's budget cannot hold a page's reads, the page is drawn with an empty data block: a list then sends its own read, while KPIs, charts and a grid's first page read through one batch of reads (`POST /api/reads`), which the budget refuses whole. A refused batch answers each of its reads with the refusal, so every widget shows its notice at once; a Retry asks again through the batch, never as a single read that would spend the same budget by another door (`-017`); the page asks once more on its own when the wait has passed, in one batch, and stops there if refused again (`-018`); and a screen reader hears the refusal once for the page, not once per widget (DEC-1650).

### What a dashboard spends of the budget

How many reads a page of KPIs and charts makes is held by the widgets themselves, not by this budget: each table-bound KPI and chart draws its figure from one aggregate read, and widgets asking the same question share one request (`APP-PAGES-KPI-022` to `-024`, [data-kpi.md — US-PAGES-DATA-COMPONENTS-DATA-KPI-READ-BUDGET](../pages/data-components/data-kpi.md)). A grid that deletes rows one after another re-reads its list once after the deletes stop, not after each (`APP-PAGES-DATATABLE-WRITE-LIMIT-005`).

### One budget for every record write (`-003`, `-010` to `-012`)

**Every record write a caller makes — `POST`, `PATCH`, `PUT` and `DELETE` under `/api/tables/*` — draws on one write budget** (DEC-588), 120 a window by default and set by `RATE_LIMIT_WRITES`, counted per caller (a signed-in person by their user, a key by the key, anyone else by address). One budget rather than one per method, because a write is a write: a budget per method would multiply what one caller may write in a window while each still refused a person deleting many records one by one. A batch is one write whatever its size, so the answer to "many records at once" is the batch endpoints, which every bulk control of a page uses (`APP-PAGES-DATATABLE-WRITE-LIMIT-001`). The refusal is the same `429` with `Retry-After` on every method.

A form a page posts natively (`_redirect` set) never lands on that `429`: the refusal sends the browser back to a page of the site — the page the form came from, or its `_redirect` — carrying a message that the requests were too many and how long to wait, and changes nothing. A request that asked for JSON keeps the JSON `429`.

### Setting the budgets

`RATE_LIMIT_READS` and `RATE_LIMIT_WRITES` each take a whole number of requests per window; a value that is not a positive whole number refuses to boot, naming the variable. The per-address ceiling `API_IP_RATE_LIMIT` runs before the session is known, so it cannot tell people apart: an operator whose users all arrive through one address — an office behind NAT, a reverse proxy that forwards one address — raises it with the number of people sharing that address.

### Implementation References

---

## Regression Tests

| Spec ID                              | Workflow                                                                                                                                                                        | Status |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `API-TABLES-RATE-REGRESSION`         | Rate limiting protects table endpoints                                                                                                                                          | `[x]`  |
| `API-TABLES-RATE-REGRESSION-2`       | Colleagues behind one address keep their own budgets, and a rate-limited dashboard says so                                                                                      | `✅`   |
| `API-TABLES-RATE-PENDING-REGRESSION` | Every record write shares one configurable budget, a person reads freely up to a configurable ceiling, each API key has its own budget, and a refused page form lands on a page | `[ ]`  |

---

## Coverage Summary

| User Story         | Title                        | Spec Count            | Status  |
| ------------------ | ---------------------------- | --------------------- | ------- |
| US-TABLES-RATE-001 | Table Endpoint Rate Limiting | 21                    | Partial |
| **Total**          |                              | **18 + 3 regression** |         |
