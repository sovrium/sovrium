# ADR 017: Cross-Island Event Bus (Typed `CustomEvent` Helpers)

**Status**: Accepted
**Date**: 2026-05-27
**Decision Makers**: Architecture Review
**Related**: [Presentation Layer Feature-Based Structure (ADR-004)](./004-presentation-layer-feature-based-structure.md), [Ecoconception as Platform Property (ADR-013)](./013-ecoconception-as-platform-property.md)

---

## Context

Sovrium's client-side runtime is built as a collection of independent **islands** — each a `React.lazy()` bundle mounted from an SSR placeholder under `src/presentation/islands/`. Islands intentionally do **not** share a state-management library: there is no Redux store, no Zustand global, no React Context that spans the page. Each island manages its own local state (`useState`) and its own server state (TanStack Query), and that has been good enough until cross-island runtime events appeared.

Two such events landed organically in Phase 5 of the PG-04 quick-edit drawer work:

| Event                  | Dispatcher                                            | Listeners                                                                           | Purpose                                                                                            |
| ---------------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `sovrium:crud-success` | `crud-form-island/submit-pipeline.ts` (since 0.9.0)   | `data-table/island/use-island-setup.ts`, `drawer-island.tsx` (`closeOnCrudSuccess`) | A bound-table mutation succeeded — sibling data-tables should invalidate; drawer should self-close |
| `sovrium:open-drawer`  | `data-table/body.tsx` (PG-04 `onRowClick.openDrawer`) | `drawer-island.tsx` (`useExternalOpenTrigger`)                                      | A row click should open the named drawer pre-populated with the row's record                       |

Both events use the browser-native `CustomEvent` API dispatched on `document`:

```ts
// Dispatcher
document.dispatchEvent(new CustomEvent('sovrium:crud-success', { detail: {...} }))
// Listener
document.addEventListener('sovrium:crud-success', (event) => {
  const detail = (event as CustomEvent).detail as { table?: string; ... } | undefined
  // ...
})
```

This works — but every listener has to **hand-cast `event.detail`**, and nothing prevents two call-sites from shipping payloads of different shapes under the same event name. The current code already shows the symptom: the data-table listener types the payload as `{ readonly table?: string; readonly operation?: string }` while the dispatcher actually emits `{ table: string; operation: 'create' | 'update' | 'delete' | 'automation'; recordId?: string }` — drift waiting to happen.

A third runtime-views cycle in the pipeline (Phase 6, the 35 PG-03 landmines) will need at least two more cross-island events (`sovrium:view-applied`, `sovrium:view-saved`). Adding them under the inline-string pattern would multiply the drift surface. This ADR locks in a small typed wrapper **before** that happens — not after.

### Constraints that ruled out other answers

1. **No new state libraries.** Sovrium has zero client-side state-management dependencies today (no Redux, no Zustand, no MobX, no Jotai). Adding one to ship two events is a 30 KB+ bundle increase per island that React.lazy()-s the client, which directly contradicts ADR-013's per-island bundle-weight discipline.
2. **No React Context across islands.** Islands are independent React roots — there is no shared provider chain. A Context-based bus would require either a portal-level mount that wraps every island (architectural inversion) or a context-bridge polyfill (extra runtime cost).
3. **SSR must stay a no-op.** Listeners and dispatchers must compile and run cleanly under `renderToString` where `document` is undefined. The native `CustomEvent` path already satisfies this with a `typeof document !== 'undefined'` guard at the dispatch site.
4. **The browser-native path already works.** `CustomEvent` + `document` listeners is a one-line API with native ref-equality unsubscribe and zero bundle cost. The only thing it lacks is TypeScript narrowing.

---

## Decision

**Introduce a typed wrapper around `CustomEvent` dispatch and `document.addEventListener` at `src/presentation/islands/runtime/event-bus.ts`. All cross-island events MUST go through it. Raw `document.dispatchEvent(new CustomEvent('sovrium:*', …))` and raw `document.addEventListener('sovrium:*', …)` are forbidden inside `src/presentation/islands/` going forward.**

The module exposes two functions and three types:

```ts
// Closed enum — adding a new event = one line here + one line in the payload map.
type SovriumEventName = 'sovrium:crud-success' | 'sovrium:open-drawer'

// Per-event payload contracts.
interface SovriumEventPayloads {
  readonly 'sovrium:crud-success': CrudSuccessDetail
  readonly 'sovrium:open-drawer': OpenDrawerDetail
}

// Typed wrappers — the compiler enforces `detail` matches `name`.
function dispatch<T extends SovriumEventName>(name: T, detail: SovriumEventPayloads[T]): void
function subscribe<T extends SovriumEventName>(
  name: T,
  handler: (detail: SovriumEventPayloads[T]) => void
): () => void // returns an unsubscribe function
```

The runtime is unchanged: `dispatch` calls `document.dispatchEvent(new CustomEvent(name, { detail }))`, `subscribe` calls `document.addEventListener(name, listener)` and returns a closure that calls `removeEventListener`. Both are SSR-safe via `typeof document === 'undefined'` guards.

### Listener gating stays with the consumer

The typed bus only delivers events; it does NOT decide which listener should react. Per-listener filtering remains in the consumer, because filtering policy is consumer-specific and not part of the contract. Two existing examples:

- `data-table/island/use-island-setup.ts` filters `sovrium:crud-success` on `detail.table.toLowerCase() === dataSource.table.toLowerCase()` so unrelated tables on the same page do not refetch.
- `drawer-island.tsx` only reacts to `sovrium:crud-success` when `closeOnCrudSuccess` is true, which itself is `!defaultOpen` — i.e. only quick-edit (PG-04) drawers that opt out of the legacy `data-click-modal` auto-open behaviour participate in CRUD-success-driven auto-close. Legacy `data-click-modal` drawers keep their own open lifecycle.

These gating rules are documented in the consumer code, not in the bus.

### Migration completed with this ADR

- `crud-form-island/submit-pipeline.ts` — dispatch site → `dispatch('sovrium:crud-success', …)`.
- `data-table/body.tsx` — dispatch site → `dispatch('sovrium:open-drawer', …)`.
- `data-table/island/use-island-setup.ts` — listener site → `subscribe('sovrium:crud-success', …)`.
- `drawer-island.tsx` — two listener sites → `subscribe('sovrium:open-drawer', …)` and `subscribe('sovrium:crud-success', …)`. The legacy `data-click-modal` DOM `click` listener stays on raw `document.addEventListener` because it listens for native `click`, not a Sovrium event.

Phase 0 baseline (`@regression` suite + island unit tests) was green before this commit and remains green after.

---

## Rationale

### Why CustomEvent (not Redux/Zustand/Context)

| Constraint                                         | CustomEvent                           | Redux / Zustand     | React Context                 |
| -------------------------------------------------- | ------------------------------------- | ------------------- | ----------------------------- |
| Zero added bundle bytes per island                 | ✓                                     | ✗ (30+ KB)          | ✗ (provider wrap each island) |
| SSR-safe (no `document` access on the server)      | ✓ (guarded)                           | ✓                   | ✓                             |
| Works across independent React.lazy() island roots | ✓ (DOM-global)                        | ✓ (singleton store) | ✗ (separate trees)            |
| Native unsubscribe semantics, no leak risk         | ✓                                     | ✓                   | ~ (manual via effects)        |
| TypeScript narrowing of payload by event name      | ✗ (raw) → ✓ (with this ADR's wrapper) | ✓                   | ✓                             |
| Browser-native, no learning surface                | ✓                                     | ✗                   | ✓                             |

The wrapper closes the only column where `CustomEvent` lost, without adopting a dependency that pays for itself only when many more pieces of cross-island state exist. If/when that day arrives, this ADR's deprecation criteria (see "Trigger Conditions for Revisiting") describe the signal to migrate.

### Why a discriminated union on `SovriumEventName` and not e.g. an `EventEmitter` class

A class-based emitter (`bus.emit('x', …)`, `bus.on('x', …)`) would work but requires either a singleton instance shipped per island (each island carries its own copy because there is no shared chunk) or a polyfill that finds a previously-mounted instance via a global. The `document`-as-bus approach is **already the shared global** by virtue of being the browser DOM, so it eliminates that bootstrap problem with zero infrastructure.

### Why the bus lives at `src/presentation/islands/runtime/`

The bus is code every island may need and no island owns, so it belongs on the floor of the island tier ladder — one tier below every island that imports it. `runtime/` is that floor.

> **Amended by W7 of the layout programme (2026-09-15).** As written, this ADR placed the bus in an `_shared/` directory under the island tree and argued that "the leading underscore is a convention signal that this directory is shared infrastructure for islands, not an island itself". That argument was the defect the ladder removes: an underscore is a signal a reader has to be told about, and `_shared/` sat beside `shared/` and `components/` with no stated difference between the three. The DECISION — one typed wrapper, all cross-island events through it — is unchanged; only the address is. W7 also planned to rename this directory to a `bus/` tier and measured that away: it held exactly this one module plus its test, and no third member existed, so `event-bus.ts` folded into `runtime/` beside the other cross-island runtime modules.
>
> The boundary argument is stronger now, not weaker. It used to rest on `presentation-island` permitting same-type imports, which permitted the bus in BOTH directions; since W7 the tiers are separate element types and `runtime/` may not import upward at all, so the bus cannot acquire a dependency on any island that uses it.

### Why the wrapper is intentionally minimal (no replay, no priority, no namespacing)

The temptation is to layer in features now (last-event replay for late-mounting listeners, listener priority ordering, namespacing for nested islands). Each is a YAGNI today: the two existing events and the two on the Phase 6 horizon have none of those needs. If a future event genuinely needs replay or ordering, this ADR's "Trigger Conditions for Revisiting" lists that as a signal to extend — not as a reason to pre-build.

---

## Consequences

### Positive

- **Type safety at the seams.** Adding a new `sovrium:*` event is a closed-set change: the union, the payload map, and (typically) one dispatcher + one or more listeners. The compiler will refuse stale call-sites that do not match the new payload shape.
- **No bundle cost.** The wrapper is ~30 LOC and ships as part of any island that imports it. Two of the four touched files already imported other helpers from sibling paths, so this changes nothing about chunking.
- **SSR stays clean.** Both `dispatch` and `subscribe` guard on `typeof document === 'undefined'` so server-side renders are no-ops with no error.
- **Listener gating remains the consumer's responsibility,** which keeps the bus from becoming a policy layer.

### Negative

- **A new closed enum to maintain.** Every cross-island event MUST be registered in `SovriumEventName` and `SovriumEventPayloads`. Forgetting to register is a compile error at the dispatch or subscribe call, which is intentional but adds one extra step.
- **Raw `document.dispatchEvent` for `sovrium:*` names is now an architectural violation,** not just an aesthetic mismatch. No ESLint rule enforces this yet (see "Open Follow-Ups"); enforcement is review-time for now.
- **The fake-`document` test harness is non-trivial** (~30 LOC) because bun:test runs under Node and there is no DOM. That cost is paid once in `event-bus.test.ts` and is not repeated per consumer.

### Neutral

- The `document`-as-bus pattern remains the runtime mechanism. This ADR is a code-organisation decision, not a runtime decision: identical event payloads cross the same wire as before.

---

## Alternatives Considered

### 1. Adopt Zustand for cross-island shared state

Rejected. Cross-island state today is exactly two events; the lower bound for justifying a state library is closer to half a dozen distinct slices with derived state and persistence concerns. Bundle weight is real (ADR-013).

### 2. React Context provider mounted around every island root

Rejected. Each island is its own `createRoot` call from `island-registry.ts`; wrapping each with a shared provider would require either reaching into the registry's mount path or building a context-bridge polyfill. Neither is justified for two events.

### 3. A class-based `EventEmitter` singleton exported from the shared tier

Rejected. Without a shared chunk, each island bundle gets its own copy of the singleton, so events dispatched from one island's `EventEmitter` are not heard by another. `document` already is the shared global; reinventing it just to wear a class skin is pure cost.

### 4. Generate the typed wrapper as part of the schema build

Rejected. The events are runtime UI concerns, not schema-author concerns; no `app.yaml` declares them. Codegen would impose a build step on something that is 30 lines of hand-written TypeScript.

---

## Trigger Conditions for Revisiting

This ADR should be revisited if any of the following becomes true:

1. **More than ~6 distinct cross-island events accumulate** and at least one needs late-mounting listener replay, listener priority ordering, or nested-island namespacing. At that point, a small in-house emitter with explicit lifecycle (not Redux) becomes cost-justified.
2. **A cross-island event needs to fan in to a derived selector** that several listeners share (e.g. "any of N bound tables changed → recompute X"). That is the signal for either Zustand or a tiny `useSyncExternalStore` layer.
3. **A cross-island event needs to participate in the server protocol** (e.g. realtime/WebSocket synthesis where each socket frame becomes a `sovrium:*` event). The bus then becomes part of a server-driven flow, and dispatch authority should move out of components.

---

## Open Follow-Ups

These are deliberately deferred and not blockers for this ADR landing:

1. **ESLint enforcement.** A `no-restricted-syntax` rule rejecting raw `document.dispatchEvent(new CustomEvent('sovrium:…', …))` and raw `document.addEventListener('sovrium:…', …)` inside `src/presentation/islands/**/*` would make this ADR self-enforcing. Not built today because the surface is small enough for review-time enforcement.
2. **Bus telemetry.** A development-mode `if (import.meta.env.DEV) console.debug(...)` inside `dispatch` would help debug event propagation. Not added today because there is no `import.meta.env.DEV` story in Sovrium yet (Bun runtime, not Vite).
3. **Phase 6 events.** `sovrium:view-applied` and `sovrium:view-saved` (anticipated for runtime views) will be added by extending the union and payload map when they land. They are NOT pre-registered here, in line with the "add when needed" rule.

---

## References

- `APP-PAGES-RECORD-DETAIL-011` — the spec that introduced `sovrium:crud-success` (Phase 5, 0.9.0).
- `src/presentation/islands/runtime/event-bus.ts` — the implementation.
- `src/presentation/islands/runtime/event-bus.test.ts` — bun:test unit tests covering round-trip, narrowing, unsubscribe, and SSR safety.
- ADR-013 — bundle-weight discipline that ruled out a state-library answer.
- ADR-004 — feature-based structure under `src/presentation/`, which the island tier ladder slots into as cross-cutting island infrastructure.
- `.claude/rules/layout.md` → "Island tiers" — the ladder the bus sits at the bottom of, and why there is no `bus` tier.
