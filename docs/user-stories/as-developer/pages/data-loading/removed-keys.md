# Removed Keys

> **Feature Area**: Pages - Data Loading
> **Schema**: refuses `dataSource.refreshMode`, a table source's `dataSource.pollIntervalMs`, `refreshMode` inside a `system` read, `onSuccess.refetch`, `comments.refreshMode`, and the sidebar's `clientSideNavigation` and `trackNavigation`
> **API Routes**: none: `sovrium validate` and `sovrium start`
> **E2E Specs**: `specs/pages/data-loading/removed-keys.spec.ts`
> **Decision**: DEC-1674; ADR-039 D2r, ADR-069

## US-PAGES-DATA-LOADING-REMOVED-KEYS: The keys the engine now owns are refused by name, with what replaced them and the line to delete

> **Status**: `[x]` Complete.

**As a** developer upgrading an app written for an earlier version,
**I want to** have every key the engine now decides on its own refused by name, with what replaced it and the line to delete,
**so that** the upgrade is a short list of deletions I can make before I restart, and no key stays in my config doing nothing.

### How It Works

A signed-in page follows its tables live, refreshes what a write changed, and moves between pages in place, all without a key. The keys that ask for these behaviours are refused:

| Key                    | Where                                                                              | What replaced it                                                                                 |
| ---------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `refreshMode`          | a data source (a component's, a tab's count, a drawer's)                           | the component follows its table live for every signed-in reader                                  |
| `pollIntervalMs`       | a data source bound to a table                                                     | the same: it only paced `refreshMode: poll`; it stays on a `system` read                         |
| `refreshMode`          | a `system` read (a component's, a KPI's)                                           | `pollIntervalMs` alone re-reads the endpoint; write `pollIntervalMs: 30000` to keep the default  |
| `refetch`              | an `onSuccess` (a fetch action, an automation action, an endpoint form, an upload) | every write refreshes what it changed; `reload: true` still reads the whole page again           |
| `refreshMode`          | `comments`                                                                         | an open thread follows its record live                                                           |
| `clientSideNavigation` | `sidebar`                                                                          | every page moves in place; one link loads in full with `data-no-spa` in its `props`              |
| `trackNavigation`      | `sidebar`                                                                          | the current entry follows every in-app move; a script of your own dispatches `sovrium:navigated` |

Every value is refused, the default written out included (`refreshMode: none`, `clientSideNavigation: true`). Each occurrence is a finding of its own, under the file that holds it (the partial, for a `$ref`), at its path, ending with the line to delete. A TypeScript config is refused the same way. `sovrium start` prints the same findings and starts nothing.

**What no key asks for.** A signed-in page never holds a figure still while it is open: a figure that must stay fixed belongs in a record of its own. A visitor who is not signed in has no live connection, so a public page over a table shows it as it was when the page loaded. A `table` with no `columns` does not edit in place: editing is declared per column.

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                                                            | Status |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-REMOVED-KEYS-001        | `sovrium validate` refuses `refreshMode` on a data source whatever its value, one finding per occurrence at its path, naming what replaced it and the line to delete | ✅     |
| APP-PAGES-REMOVED-KEYS-002        | `sovrium start` refuses a data source carrying `refreshMode` and starts nothing, while the same app without it boots                                                 | ✅     |
| APP-PAGES-REMOVED-KEYS-003        | `sovrium validate` refuses `pollIntervalMs` on a data source bound to a table, and accepts it on a `system` read                                                     | ✅     |
| APP-PAGES-REMOVED-KEYS-004        | `sovrium validate` refuses `refreshMode` inside a `system` read and a KPI's, saying `pollIntervalMs` alone now polls and how to keep the 30-second default           | ✅     |
| APP-PAGES-REMOVED-KEYS-005        | A `system` read with `pollIntervalMs` and no `refreshMode` reads its endpoint again on that interval, so a change made elsewhere shows without a reload              | ✅     |
| APP-PAGES-REMOVED-KEYS-006        | `sovrium validate` refuses `refetch` in a fetch action's and an automation action's `onSuccess`, an empty list included, while `reload: true` still validates        | ✅     |
| APP-PAGES-REMOVED-KEYS-007        | `sovrium start` refuses an `onSuccess` carrying `refetch` and starts nothing, while the same app without it boots                                                    | ✅     |
| APP-PAGES-REMOVED-KEYS-008        | `sovrium validate` refuses `refreshMode` on a `comments` thread, saying an open thread now follows its record live                                                   | ✅     |
| APP-PAGES-REMOVED-KEYS-009        | `sovrium start` refuses a `comments` thread carrying `refreshMode` and starts nothing, while the same thread without it boots                                        | ✅     |
| APP-PAGES-REMOVED-KEYS-010        | `sovrium validate` refuses `clientSideNavigation` on a sidebar whether `true` or `false`, naming `data-no-spa` for a link that must load in full                     | ✅     |
| APP-PAGES-REMOVED-KEYS-011        | `sovrium start` refuses a sidebar carrying `clientSideNavigation` and starts nothing, while the same sidebar without it boots                                        | ✅     |
| APP-PAGES-REMOVED-KEYS-012        | `sovrium validate` refuses `trackNavigation` on a sidebar, naming the event a script of your own dispatches                                                          | ✅     |
| APP-PAGES-REMOVED-KEYS-013        | `sovrium start` refuses a sidebar carrying `trackNavigation` and starts nothing, while the same sidebar without it boots and marks the current entry                 | ✅     |
| APP-PAGES-REMOVED-KEYS-014        | A removed key is refused the same way in a `$ref` partial, reported under the partial's file, and in a TypeScript config                                             | ✅     |
| APP-PAGES-REMOVED-KEYS-REGRESSION | A workshop written for the previous version is refused key by key, then boots and polls its endpoint once the keys are deleted                                       | ✅     |

### Related criteria held elsewhere

- **The repository's own templates and the operator console validate on the new schema**: the template bundle specs and the template specs (`specs/templates/`, `specs/cli/template-claude-bundle.spec.ts`, `specs/cli/init-template-bundle.spec.ts`) and the console's specs, which boot those configs; no criterion here repeats them.
- **A signed-in page follows another person's change without a key**: [row events](./row-events.md).
- **Every write refreshes what it changed**: the write-refresh stories (DEC-1667).

### Unit contracts (E2E cannot reach them all)

- **Each sentence is pinned** by the removed-key module's test, as every area module's is (`REMOVED_*_KEYS` / `*_HINTS` exports), including the endpoint form's and the upload's `onSuccess.refetch`, a tab count's data source and a drawer's.
- **The hint lookup answers every node a data source schema decodes**, not only a component's `dataSource`, and a `system` read's own `refreshMode` gets the `system` sentence, not the data source one.
- **`refetch: []`** reaches the removal's sentence before the "at least one id" rule.

### Not in this story

- **Following other people's changes**: [row events](./row-events.md).

### Implementation References

- **Decision**: DEC-1674; ADR-039 D2r; ADR-069 (C1, C2)
- **Refusal chain**: `src/domain/models/app/removed-key-hints.ts` (`HINT_LOOKUPS`), `pages/components/data-source-removed-keys.ts`
- **Upgrade note**: `src/docs/guides/upgrade-rollback.md`
