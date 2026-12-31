# Sidebar Client Current Marker

> **Feature Area**: Pages - Navigation Components
> **Schema**: `src/domain/models/app/pages/components/component-types/layout/sidebar.ts`

---

## Overview

On a page load the current-entry mark is resolved server-side: `resolveSidebarCurrentEntries` compares each entry's `href` against the request path and the matching one is rendered with `aria-current="page"`.

When the content region is swapped in place, a sidebar kept OUTSIDE the swapped region survives the swap, so its mark is re-derived in the browser: `aria-current` is what a screen reader is told, and it has to name the page the reader is on.

This is engine behaviour, with no key: every sidebar keeps its mark on the page the reader is on.

### Component Types Covered

| Component | Schema Type | Purpose                                                         |
| --------- | ----------- | --------------------------------------------------------------- |
| Sidebar   | `sidebar`   | Navigation container that outlives the content region beside it |

---

## US-PAGES-NAVIGATION-SIDEBAR-CLIENT-CURRENT: Sidebar Client Current Marker

**As a** developer,
**I want to** have a sidebar re-derive its current-entry mark after a same-document navigation,
**so that** the one element answering "where am I" keeps telling the truth in an app that swaps its content in place.

### Configuration

```yaml
pages:
  - name: shell
    path: /
    components:
      - type: sidebar
        props:
          id: app-sidebar
        groups:
          - label: Data
            items:
              - label: Home
                href: /
              - label: Records
                href: /tables
                activeMatch: prefix
                children:
                  - label: Clients
                    href: /tables/clients
                  - label: Orders
                    href: /tables/orders
              - label: Reports
                href: /reports
```

### The `sovrium:navigated` event contract

A same-document navigation has two parties.

**The swapper** updates `window.location` — by `pushState`, `replaceState`, or by handling a `popstate` — and THEN announces the move:

```js
document.dispatchEvent(
  new CustomEvent('sovrium:navigated', { detail: { path: window.location.pathname } })
)
```

**The sidebar** re-runs each entry's `activeMatch` against the current location. It reads `window.location` rather than trusting `detail.path`, which is carried for convenience and for listeners that want it; a consumer that trusted the payload would disagree with the address bar the moment a swapper announced a path it had not actually navigated to.

The sidebar also listens for `popstate` directly, so browser back and forward work with **no cooperating swapper at all**.

The event belongs to the closed `SovriumEventName` enum in `src/presentation/islands/runtime/event-bus.ts` (ADR-017), which is where every cross-island `document` event is declared and typed. The console's own swapper dispatches it too: `src/presentation/islands/navigation/spa-nav-controller.ts` fires `sovrium:navigated` on `document` right after its `pushState`, so the console's sidebar listens for the same public event as any other app's.

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                                                                                                                                                     | Status |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-SIDEBAR-CURRENT-001 | The mark moves to the entry matching an announced same-document navigation                                                                                                                                                                    | ✅     |
| APP-PAGES-SIDEBAR-CURRENT-002 | The mark follows browser back and forward, with no cooperating swapper                                                                                                                                                                        | ✅     |
| APP-PAGES-SIDEBAR-CURRENT-003 | activeMatch is re-evaluated by the same rule on the client as on the server                                                                                                                                                                   | ✅     |
| APP-PAGES-SIDEBAR-CURRENT-005 | A disclosure opens with its section and is never re-opened after a manual collapse                                                                                                                                                            | ✅     |
| APP-PAGES-SIDEBAR-CURRENT-006 | A sidebar drawn as a drawer inside a shell layout, shown to one role: after an in-page navigation into a section, the entry shown only inside that section appears and the mark moves to the destination; after leaving it, the entry is gone | ✅     |
| APP-PAGES-SIDEBAR-CURRENT-007 | A sidebar moves its mark to the entry of the new address on an announced same-document navigation, and follows browser back                                                                                                                   | ✅     |

### Implementation Notes

- **`-002` is the strongest test in the file** because nothing is simulated: `page.goBack()` is a real same-document history move that no island asked for and nothing announced.
- **`-001`, `-003` and `-005` drive the swapper's half from the spec**, which fulfils exactly the documented contract — `pushState`, then dispatch — and nothing more.
- **The client rule is the SAME rule as the server's.** `exact` and `prefix` are re-evaluated identically, including the guard that stops a root entry (`href: /`) claiming every path in the app under prefix matching. A client re-derivation that only compared for equality would unmark a reader's own section the moment they opened an object.
- **Auto-expand is one-directional.** A disclosure whose section becomes current opens; one the reader shut is not re-opened while they stay inside that section, because doing so would undo a deliberate choice on every move they make. Leaving the section and returning is a new arrival, and opens it again.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/layout/sidebar.ts`
- **Server pass**: `src/presentation/render/resolve/sidebar-current-resolver.ts` → the `exact` / `prefix` rule the client mirrors
- **Event bus**: `src/presentation/islands/runtime/event-bus.ts` → the closed `SovriumEventName` enum
- **Dispatcher**: `src/presentation/islands/navigation/spa-nav-controller.ts` → dispatches `sovrium:navigated` on `document` after `pushState`
- **Renderer**: `src/presentation/render/registry/sidebar-groups.tsx`

---

## Regression Tests

| Spec ID                                | Workflow                                                                           | Status |
| -------------------------------------- | ---------------------------------------------------------------------------------- | ------ |
| `APP-PAGES-SIDEBAR-CURRENT-REGRESSION` | A sidebar that outlives its content region keeps telling the reader where they are | `[ ]`  |

---

## Coverage Summary

| User Story                                 | Title                         | Spec Count           | Status   |
| ------------------------------------------ | ----------------------------- | -------------------- | -------- |
| US-PAGES-NAVIGATION-SIDEBAR-CLIENT-CURRENT | Sidebar Client Current Marker | 6                    | Complete |
| **Total**                                  |                               | **6 + 1 regression** |          |
