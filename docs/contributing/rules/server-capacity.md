# Server capacity: refuse fast, cancel, share (ADR-073)

> Generated from [`.claude/rules/server-capacity.md`](../../../.claude/rules/server-capacity.md) by `bun run build:agent-instructions`. Do not edit this copy: change the source, then run that command.
>
> **Applies** when you touch `src/infrastructure/server/**`, `src/infrastructure/database/**`, `src/infrastructure/export/**`, `src/presentation/api/**`, `src/presentation/islands/runtime/**`, `src/application/use-cases/pages/**`, `src/application/use-cases/tables/**`, `src/domain/models/process-env/**`, `specs/perf/**`.
>
> An agent named here is a role: its prompt is `.claude/agents/<name>.md`. Without subagents, play one role at a time.

Long form: `docs/architecture/patterns/admission-and-cancellation.md`; tags: `data-loading.md`;
review: `performance-checklist.md`.

## 2. Admission [now]

- **SC2.1** Every route and page funnel has one class: own action, page load and sign-in,
  background refresh, export and automation.
- **SC2.2** A full queue answers `503` + `Retry-After` at once, a "busy" page for a page load;
  [p0] a queued one waits up to `API_TIMEOUT_MS`.
- **SC2.3** An automation run waits `queued`, never refused; a write is never refused for a read.
- **SC2.4** A page's statement width is one engine constant; every `Effect.all` states `concurrency`.

## 3. Cancellation [now; a page `GET`: p0]

- **SC3.1** A request whose reader left stops its work: the PostgreSQL statement is cancelled;
  on SQLite its reader is set aside, unwaited (ADR-074 D2).
- **SC3.2** `Effect.timeout` answers, it does not stop work: pass the request's signal down.
- **SC3.3** A write already started is never cancelled.
- **SC3.4** Several reads on one snapshot: `readInOneSnapshot`, never a transaction (ADR-074 D6).

## 4. Shared reads, not caching [now]

- **SC4.1** Identical pure reads in flight share one computation, keyed by read, write generations and
  permission fingerprint; nothing is kept once it settles. [p0] on replicas.
- **SC4.2** Never widen the read-set cache (ADR-070) for it.

## 5. Statement timeout [now]

- **SC5.1** Default = the request deadline; `DATABASE_STATEMENT_TIMEOUT_MS` overrides; migrations
  and backups exempt; counted, never silent. [p0] a page `GET`.

## 6. SQL shapes [p1]

- **SC6.1** [now] A lookup or rollup reads base rows, one join per relationship (`SQL Read Shape`).
- **SC6.2** Counts, groups, totals and windows run on the base table; computed columns only for
  the window's rows.
- **SC6.3** Both engines give identical answers, asserted by a parity spec.
- **SC6.4** A batch write is a few statements whatever its rows, all-or-nothing, one
  announcement; never reads each row back through the view.

## 7. Owners

Classes `product-specs-architect`; defaults `spec-implementer`; this file, `perf:check`:
`repo-toolchain-architect`.
