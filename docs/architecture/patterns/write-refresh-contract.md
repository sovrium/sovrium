# Write-refresh contract: a write refreshes every concerned element, at once

**Status**: the design as decided. The amendments of ADR-068 record what is built, and win wherever
the two differ. Decision record:
[ADR-068](../decisions/068-write-refresh-contract-and-engine-navigation.md). Lane checklist:
`.claude/rules/data-loading.md` §5.

**Scope**: every write a page can make (record forms, dialog forms, public forms, inline grid
edits, kanban drags, deletes, imports, uploads, `fetch` actions to a webhook, automation runs
started by a write) and every element on the page that shows what was written.

A path written without its `src/` prefix is planned and does not exist yet.

## Rationale

Today only the data grid reacts to another element's write. A KPI, chart, kanban, list, gallery,
calendar or badge stays stale until a reload, unless the author set `refreshMode`; server-drawn
content changes only when the author lists it in `refetch`, or with `reload: true`, which reloads
the document. Apps rely on that full reload. The author is asked to
enumerate dependencies the engine already knows: which tables each element reads, and which
tables each write touched.

So the server says what a write touched, every element says what it reads, and one client entry
point matches the two.

## The contract

**Server side**:

1. A **mutation id** on every write: a correlation token (≤ 64 characters, never authorisation),
   carried into automation runs, onto queued run rows and into change events, and delivered in
   events only to the writer's own connections.
2. The **write receipt**: `X-Sovrium-Wrote` lists the tables written and the ids touched,
   filtered to tables the caller may read and to rows the caller may read (a row the caller cannot
   read gives no id; its table is marked stale). Past 100 ids or 4 KB it is table-only. A read
   model or system source answers `X-Sovrium-Read-Set`.
3. **Order at commit**: commit, bump the table's write generation, respond, publish the change
   event. The receipt carries the generations; the follow-up read sends
   `X-Sovrium-Min-Generation`, so a process that has not bumped yet reads live.

**Client side**: every write ends in `applyWrite({ mutationId, tables, ids, kind,
record? })` (`presentation/islands/runtime/apply-write.ts`). Every island query declares
`meta: { reads, class }` through `presentation/islands/runtime/planned-query.ts`.

| Concerned element                                                                                      | How it refreshes                                                                                                                                        | Target                             |
| ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| The touched row or control                                                                             | Optimistic paint, pending style                                                                                                                         | ≤ 50 ms after input                |
| Other row lists, edit or delete                                                                        | Patched by record id in the same frame                                                                                                                  | ≤ 50 ms after input                |
| Other row lists, create                                                                                | Re-read after the answer (only the server knows filters, sort and row rules)                                                                            | ≤ answer + 300 ms                  |
| Counts, figures, charts, badges, read models                                                           | One batched re-read (`POST /api/reads`) after the answer; never optimistic                                                                              | ≤ answer + 300 ms                  |
| Server-drawn regions (record text, repeats, conditional sections, sidebar entries, breadcrumbs, title) | Regions-mode partial: only the regions whose read set meets the written tables; until then, the in-place refresh of the main region                     | ≤ answer + 500 ms p75              |
| A write made through an automation                                                                     | The receipt when the run ends before the response; otherwise its change events carry the mutation id, and the page keeps the pending refresh up to 30 s | as above, from the run's end       |
| A refused write (validation, permission, conflict)                                                     | Snapshot restored; field errors inline, other errors as a toast at the control; no ghost row                                                            | rollback ≤ 100 ms after the answer |
| Other pages already visited                                                                            | Dropped from the visited-page cache when their read set meets the written tables                                                                        | fresh on revisit                   |
| Other tabs and other users                                                                             | The same `applyWrite`, fed by row events over the page connection; the writer ignores its own echo                                                      | p75 ≤ 500 ms                       |

A region holding focus, an open editor or unsaved input is swapped only after blur; scroll is
kept. A query with no known read set re-reads after any of the caller's own writes. After any
write, **0 document loads** except a language change.

**Forms and actions**: the default edit form submits by script (the native post stays
the no-JavaScript path); `reload: true` refreshes the main region, the shell regions and the
title in place; deleting the record the page shows navigates in-app (back, else the parent path,
else home); a 5 s Undo where restore exists, never on a GDPR erasure.

## Enforcement

| Rule                                                                      | Held by                                                             | From                                 |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------- | ------------------------------------ |
| Every write commits through the announcing primitive                      | Change Feed Write Coverage                                          | enforcing, before the read-set cache |
| Every write operation accepts the mutation id and declares the receipt    | Write Receipt Coverage (generated OpenAPI + unit test)              | enforcing                            |
| Island queries only through `planned-query` with `meta.reads` and `class` | ESLint + the wrapper's type                                         | shrink-only baseline                 |
| No `setQueryData` / `invalidateQueries` outside the runtime               | custom `sovrium/*` rule                                             | baseline, drained                    |
| No `location.reload()` in islands                                         | custom `sovrium/*` rule                                             | baseline, drained                    |
| 0 document loads per write kind; the targets above                        | `perf:check` write-refresh scenarios (count gated, clocks reported) | gated                                |

## Examples

✅ A save that tells the page what it changed.

```typescript
const answer = await saveRecord(input, { mutationId })
applyWrite({ mutationId, ...readReceipt(answer), kind: 'update', record: answer.record })
```

✅ An island that can be refreshed because it says what it reads.

```tsx
usePlannedQuery({ key, meta: { reads: ['deals', 'companies'], class: 'derived' } })
```

❌ A hand-made optimistic update and a reload.

```tsx
queryClient.setQueryData(['deals'], (rows) => [...rows, draft]) // bypasses snapshot and rollback
window.location.reload() // a document load after a write
```

❌ A refresh list in the config.

```yaml
onSuccess: { refetch: [kpi-revenue, deals-table] } # the author enumerating what the engine knows
```

## Common pitfalls

- **An id in the receipt for a row the caller cannot read.** It confirms the row exists: the
  anti-enumeration rule (S1) applies to write answers too.
- **Optimism for a figure.** A count under row rules cannot be guessed in the browser; derived
  elements always re-read.
- **Swapping a region under the cursor.** Defer until blur, or the person loses what they typed.
- **A write route outside the primitive** (a raw statement, a new repository method that does not
  announce): every cache and every other tab is now stale, silently.
- **Writing the visited-page cache to storage.** Memory only, cleared on sign-out and on an access
  change.

## Related

- [ADR-068](../decisions/068-write-refresh-contract-and-engine-navigation.md),
  [ADR-067](../decisions/067-engine-owns-data-loading-page-data-plan.md),
  [ADR-017](../decisions/017-cross-island-event-bus.md) (its write event becomes an alias of
  `applyWrite`)
- [page-data-plan.md](./page-data-plan.md), [engine-navigation.md](./engine-navigation.md),
  [islands-data-fetching.md](./islands-data-fetching.md),
  [soft-delete-by-default.md](./soft-delete-by-default.md)
