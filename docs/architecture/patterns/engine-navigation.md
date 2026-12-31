# Engine navigation: in-page navigation on every page, decided by the engine

**Status**: the design as decided. The amendments of ADR-068 record what is built, and win wherever
the two differ. Decision record:
[ADR-068](../decisions/068-write-refresh-contract-and-engine-navigation.md) D5 to D8. Lane
checklist: `.claude/rules/data-loading.md` §8.

**Scope**: every click on a same-app link, back and forward, the partial the server answers,
prefetch, and the regions swapped in place.

A path written without its `src/` prefix is planned and does not exist yet.

## Rationale

Today in-page navigation exists only on pages with a sidebar
(`src/presentation/render/page/page-island-detection.ts`), the partial is the full render with the
shell cut away (`src/presentation/api/runtime/content-partial.ts`), and server-only shell parts (a
sidebar entry gated by visibility, the current mark) are not refreshed after a swap. An app that
turns navigation off to stay correct reloads the document and re-evaluates every script on each
sidebar click. Whether a click reloads the document is not a decision a config
author can make well; the engine knows which destinations it can swap safely.

## The pattern

```
click ──▶ interceptor (eager, tiny) ──full load?──▶ yes: let the browser navigate
                    │ no
                    ▼
         controller (lazy, loaded on first intent)
                    │
     visited-page cache hit? ──yes──▶ show at once, revalidate behind, swap only if changed and untouched
                    │ no
     prefetched partial? ──yes──▶ use it
                    │ no
                    ▼
         GET partial (destination plan + regions) ──▶ swap main region and shell regions
```

**When the engine loads the document instead**: a modifier or middle click, `target="_blank"`, a
download, another origin, `/_admin`, `/api/`, `/assets/`, a fragment link, a destination declaring
`scripts` or `presence`, an error or redirect answer, an answer that does not echo the partial
header. The one author-level opt-out is the per-link `data-no-spa` attribute.

| Piece                | Behaviour                                                                                                                                                                                                                                                        | Home                                                                     | Wave |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ---- |
| Interceptor          | Decides swap or full load; stays in the eager bundle and stays tiny                                                                                                                                                                                              | `src/presentation/islands/navigation/spa-nav-click.ts`                   | 1    |
| Controller           | Request, swap, recovery; loaded on the first hover or click of an app link                                                                                                                                                                                       | `src/presentation/islands/navigation/spa-nav-controller.ts` and siblings | 1    |
| Every page           | No sidebar needed; static builds swap (regions are extracted from the full static page); never on the operator console (it has its own)                                                                                                                          | the island detection and the static build navigation service             | 1    |
| Shell regions        | Sidebar entries, current mark, title carried by the partial as addressed regions; the current mark tracks itself when the sidebar is outside the swapped region                                                                                                  | `src/presentation/api/runtime/content-partial.ts`                        | 1    |
| Prefetch             | Hover or focus held 65 ms, or touch start; kept 30 s; `Sec-Purpose: prefetch`; the server may answer 204 for an uncached read model; skipped under `Save-Data` and low-data mode                                                                                 | `presentation/islands/navigation/spa-nav-prefetch.ts`                    | 1    |
| Visited-page cache   | The last ~20 partials of the tab, in memory only, keyed by the signed-in user; revisit and back/forward show at once; dropped on sign-out, on close codes 4401 and 4001, on another user signing in in another tab, and per page when a write meets its read set | `presentation/islands/navigation/spa-nav-visited.ts`                     | 1b   |
| First-visit feedback | Within 100 ms: content dimmed, progress bar                                                                                                                                                                                                                      | controller                                                               | 1b   |
| Plan-only partial    | Runs only the destination's plan and region, and streams                                                                                                                                                                                                         | `src/presentation/api/runtime/content-partial.ts`                        | 2b   |
| Regions mode         | After a write, re-renders only the regions whose read set meets the written tables, deferred until blur                                                                                                                                                          | `presentation/render/page/region-render.tsx`                             | 2b   |

Every swap unmounts the swapped islands, keeps focus management and the live-region
announcement (ADR-058), and keeps scroll where the person expects it.

## Enforcement

| Rule                                                                                                                                                    | Held by                                                                                     | From                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ---------------------------- |
| The controller, prefetch and visited cache stay out of the eager closure                                                                                | `Island Payload Budget` assertion                                                           | gated                        |
| A prefetched click sends no document request; a click settles within budget                                                                             | `perf:check` navigation, revisit and back-forward scenarios (counts gated, clocks reported) | gated                        |
| A section-only sidebar entry appears and the mark moves after a swap; a page without a sidebar swaps; a static build swaps; `data-no-spa` loads in full | E2E specs in `specs/pages/navigation/`                                                      | gated                        |
| No navigation-mode key in the schema                                                                                                                    | `Infrastructure Key Census` (parent programme)                                              | when that programme lands it |

## Examples

✅ A link that must load in full, said once, on the link.

```html
<a
  href="/reports/export"
  data-no-spa
  >Download the export</a
>
```

✅ A server-only shell part in an addressed region, so the partial can carry it.

```tsx
<nav data-region="sidebar">{visibleEntries.map(renderEntry)}</nav>
```

❌ Turning navigation off because a part goes stale.

```yaml
sidebar: { clientSideNavigation: false } # refused: fix the region instead
```

❌ Keying behaviour on a component's presence.

```typescript
const spa = page.components.some((c) => c.type === 'sidebar') // navigation is every page's
```

## Common pitfalls

- **A shell part drawn outside any region.** It goes stale after the first swap.
- **Page data in `localStorage` or IndexedDB.** It survives sign-out on a shared device.
- **Eager imports of the controller.** The eager closure has almost no headroom; only the
  interceptor belongs there.
- **Prefetching what is expensive to compute.** The server may answer a prefetch with 204; do not
  treat that as an error.

## Related

- [ADR-068](../decisions/068-write-refresh-contract-and-engine-navigation.md),
  [ADR-067](../decisions/067-engine-owns-data-loading-page-data-plan.md) D8 and D9
- [write-refresh-contract.md](./write-refresh-contract.md), [page-data-plan.md](./page-data-plan.md),
  [islands-architecture.md](./islands-architecture.md)
