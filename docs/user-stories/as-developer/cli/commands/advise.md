# `sovrium advise` — Security, Performance and Form Tips for an App

> **Feature Area**: CLI - Operations
> **Command**: `sovrium advise [config] [--database] [--json] [--strict]`
> **Source**: `src/cli/commands/advise.ts`
> **E2E Specs**: `specs/cli/commands/advise.spec.ts`
> **Decision**: DEC-1539 point 3 and its Amendments A1, A2 and A3
> **Status**: `[~]` Partial — the tips read from form analytics are not written (below)

---

## US-CLI-COMMANDS-ADVISE: Learn what to fix in my app before it bites

**As a** developer or operator of a Sovrium app,
**I want to** run one command that lists what is risky or slow in my app, each finding with where it is and what to change,
**so that** I close an open door or add a missing index before a user finds it, and my CI can refuse a change that opens one.

### Behavior

1. **What it reads.** The configuration, exactly as `sovrium validate` reads it; the operator's environment (`BASE_URL`); and, with `--database`, the database the app runs on (`DATABASE_URL`, else the default SQLite file of the data directory), read-only. A configuration that does not validate prints the validation report instead, and exits `1`.
2. **A finding.** Each finding has a rule name, a category (`security`, `performance` or `forms`), a severity (`high`, `medium` or `low`), the path in the configuration it is about (`tables.invoices.permissions.create`), what is wrong and what to change. The human report prints one block per finding, the highest severity first, then a summary line `<n> findings: <h> high, <m> medium, <l> low`; with none, it prints `No findings.`.
3. **The security rules.**
   - `public-table-write` (high): a table any visitor may create, update or delete records in (`create`, `update` or `delete` is `all`).
   - `public-table-read` (medium): a table any visitor may read.
   - `literal-secret` (high): a credential written as a literal value instead of a `$env.` reference: a `token`, `secret`, `password`, `apiKey` or `clientSecret` property, or a `key` under a `type` naming a key; a header value in any `headers` map for `Authorization`, `Proxy-Authorization`, `Cookie`, `X-Api-Key` or a header whose name holds `token`, `secret` or `key`; a `default` in the top-level `env` list for a variable whose name holds `SECRET`, `PASSWORD` or `TOKEN` or ends in `_KEY`; and any string shaped like a known credential wherever it is written (`sk_live_`, `sk_test_`, `rk_live_`, `whsec_`, `ghp_`, `github_pat_`, `glpat-`, `xoxb-`, `xoxp-`, an `AKIA` access key id, a `-----BEGIN … PRIVATE KEY-----` block). The report names the path; it never prints the value.
   - `insecure-base-url` (high): `BASE_URL` set to an `http://` address whose host is not `localhost` or a loopback address.
   - `private-connection-host` (medium): a connection whose address is written as a private host: `localhost`, a loopback, private or link-local address, or a name ending in `.local` or `.internal`. The host is judged from what is written; nothing is resolved and nothing is sent over the network.
   - `admin-without-two-factor` (medium): an app with an `admin` role whose sign-in does not require two-factor authentication for it.
4. **The performance rules.** `derived-index-overflow` (low) reads the configuration alone: a table read in more ways than the eight indexes the engine derives on it can serve, naming the fields of each index left out and the views, data sources or rules reading them. With `--database`, `superseded-index` (low): an index the engine did not create, neither unique nor partial, whose fields lead an index the engine keeps anyway, naming it, the index covering it and the statement that drops it. The engine indexes every view it serves, so a view filtering a large table on a field with no index is not a finding. Without `--database` the report prints `Performance rules need --database.` once, and no finding that needs it.
5. **Read-only, always.** `--database` opens SQLite read-only and PostgreSQL in a read-only transaction. It runs no statement that writes: no `ANALYZE`, no index, no temporary table. A database that cannot be opened read-only is refused with exit `1`, never opened for writing instead.
6. **The form tips read from the configuration.** `form-many-required-questions` (low): a form with more than 10 required questions. `form-long-single-page` (low): a form with more than 20 questions and no steps.
7. **`--json`** prints `{ "findings": [ { "rule", "category", "severity", "path", "message", "fix" } ], "summary": { "high", "medium", "low" } }` and nothing else on standard output.
8. **`--strict`** exits `1` when at least one finding is high, for a CI step that refuses such a change; otherwise the exit code is `0` whenever the report is printed.

### Not covered: tips from the form analytics

Tips read from how a form is answered (a question where many respondents leave, a form that takes long to complete) need the visits, starts, time to complete and drop-off per question that the form analytics do not keep. Two are named: `form-question-drop-off` (medium, a question where at least 30% of at least 20 respondents who reached it left the form) and `form-slow-completion` (low, a median time to complete above five minutes).

### Unit contracts

These hold in the implementation's unit tests, since an end-to-end spec cannot observe them:

- **Nothing over the network.** Running `sovrium advise` with the network disabled (`SOVRIUM_DISABLE_NETWORK=1`) gives the same report; the private-host rule is a pure function of the written host.
- **No value printed.** For every rule, the report built from a configuration whose secrets and URL passwords are known strings contains none of them.
- **PostgreSQL read-only.** The `--database` reader on PostgreSQL issues `SET TRANSACTION READ ONLY` before its first read; the record count comes from `pg_class.reltuples`.

### Acceptance Criteria

| Spec ID               | Criterion                                                                                                                                                                                  | Status |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| CLI-ADVISE-001        | `sovrium advise` reports a table any visitor may write to and a credential written as a literal, each with its severity, its path and what to change, and never prints the literal's value | ✅     |
| CLI-ADVISE-002        | `sovrium advise --json` prints the findings and their summary as JSON and nothing else                                                                                                     | ✅     |
| CLI-ADVISE-003        | `sovrium advise --strict` exits 1 when a high finding is reported and 0 when the findings are medium or low                                                                                | ✅     |
| CLI-ADVISE-004        | `sovrium advise` reports an `http://` `BASE_URL` on a public host, and a configuration with no finding prints `No findings.`                                                               | ✅     |
| CLI-ADVISE-005        | `sovrium advise` reports a form with more than 10 required questions, and says performance rules need `--database` when it is not given                                                    | ✅     |
| CLI-ADVISE-006        | `sovrium advise --database` on SQLite reads a large table without reporting the view the engine indexes, and leaves the database without `ANALYZE` statistics and its records untouched    | ✅     |
| CLI-ADVISE-007        | `sovrium advise` says nothing about a form anyone may submit, since every form carries a honeypot and a rate limit it cannot turn off                                                      | ✅     |
| CLI-ADVISE-008        | `sovrium advise` reports a credential written in a request header, in an `env` default and in a string shaped like a known key, naming each path and printing none of the values           | ✅     |
| CLI-ADVISE-009        | `sovrium advise` reports the reads of a table that would need more than eight indexes, naming the reads each left-out index would serve                                                    | ✅     |
| CLI-ADVISE-010        | `sovrium advise --database` reports an index an earlier version left that an index the engine derives now covers, and the view that reads it is not reported                               | ✅     |
| CLI-ADVISE-REGRESSION | A developer runs the advisors on an app, fixes what they report, and the report comes back clean                                                                                           | ✅     |

### Implementation References

- CLI: `src/cli/commands/advise.ts`, its help in `src/cli/runtime/advise-help.ts` (registered in `command-help.ts`), the flags `--database` and `--strict` in `src/cli/runtime/flag-vocabulary.ts`, the dispatch key in `src/cli/index.ts`
- Rules: `src/domain/models/app/advise-service.ts` (security and form rules) and `src/domain/models/app/advise-performance-service.ts` (the performance rule), pure functions over the configuration as written
- Database reader: `src/infrastructure/database/table-statistics-reader.ts`, read-only
- Form analytics: `src/application/use-cases/admin/forms-analytics-read-operations.ts` (no step history kept)
