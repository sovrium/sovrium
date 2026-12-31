# Islands Architecture

## Overview

**Status**: **Implemented** (since 0.2.5)
**Purpose**: Hybrid SSR approach where the server renders everything and only interactive components get client-side React roots
**Integration**: React 19, Hono SSR, Bun.build(), TanStack Query, TanStack Table
**Key Principle**: Server renders the entire page to HTML; the client mounts independent React roots only into `[data-island]` marker elements

The Islands Architecture in Sovrium is registry-based: the component type (e.g. `table`) determines whether a section is rendered as a static HTML component or as an island placeholder that gets mounted on the client with a full React root.

> **How to read this page (structural pass, 2026-09-10).** A naming correction in
> wave D fixed the schema literal — the data grid is `table`, not `data-table` —
> and left the structural half standing, with a note saying so. This is that
> follow-up: the file layout, the script-injection predicate, the registry
> section and the add-an-island steps are rewritten from the live tree. Four dead
> paths (`data-table-island.tsx`, `data-table-body.tsx`,
> `data-table-formatting.tsx`, `search-island.tsx`) and two symbols that exist
> nowhere in `src/` (`ISLAND_SECTION_TYPES`, `ISLAND_TYPES`) are gone.
>
> **No inventory count appears anywhere below, on purpose.** The registry, the
> type set and the directory listing all move with every island added, and a
> number copied into prose is the drift this page keeps acquiring. Each place
> that would have carried one carries the command to re-derive it instead;
> `Island Drift` inside `bun run quality` prints the live figures on every run.
> The code blocks show the SHAPE of a mechanism and are labelled as such.
>
> One thing that looks like drift and is not: the island **directory**
> `src/presentation/islands/data-table/` keeps its name on purpose, because the
> island payload ceilings are file-keyed, and the low-data-mode middleware emits a
> literal `data-fallback="data-table"` marker. Only the schema type literal, the
> registry key and the `data-island` attribute value became `table`.

## Architecture Decision: Islands vs Full Hydration vs HTMX

### Why Islands Architecture for Sovrium?

**Sovrium's Core Philosophy**: Configuration-driven applications where app schemas declare page sections, and the component type determines interactivity.

| Aspect                  | Islands (Chosen)                    | Full React Hydration      | HTMX                           |
| ----------------------- | ----------------------------------- | ------------------------- | ------------------------------ |
| **JavaScript Bundle**   | Only interactive components         | Entire React tree         | Minimal JS, server-driven      |
| **Schema Integration**  | Natural fit (type-based registry)   | All-or-nothing            | Requires different server arch |
| **Progressive**         | Works without JS (skeleton visible) | Requires full hydration   | Works without JS               |
| **Complex UI**          | Full React capabilities             | Full React capabilities   | Limited client-side logic      |
| **Developer DX**        | Standard React components           | Standard React components | Different paradigm             |
| **Multi-Tenancy Ready** | Per-app island configuration        | Same bundle for all apps  | Different routing model        |
| **Existing Stack**      | Extends current architecture        | Status quo (optimization) | Requires architectural shift   |
| **TanStack Query**      | Works seamlessly in islands         | Works everywhere          | Not compatible                 |
| **TanStack Table**      | Works as island component           | Works everywhere          | Requires server-side rendering |

### Architectural Rationale

Islands Architecture aligns with Sovrium's vision:

1. **Type-Based**: The component type (e.g. `table`) determines island status via the registry
2. **Multi-Tenancy**: Each app can have different page sections with different island types
3. **Progressive Enhancement**: Loading skeletons render server-side; content is visible before JS loads
4. **Performance**: Only loads JavaScript for components that need interactivity
5. **React-First**: Leverages existing React 19 + Hono SSR infrastructure

## How It Works

### End-to-End Flow

```
┌─────────────────────────────────────────────────────────────┐
│ 1. App Schema defines page sections                          │
│    Section type "table" resolves to a key in ISLANDS        │
└────────────────┬────────────────────────────────────────────┘
                 │
                 ▼ Component registry lookup
┌─────────────────────────────────────────────────────────────┐
│ 2. SSR: island-components.tsx renders placeholder            │
│    <div data-island="table"                                 │
│         data-island-props='{"dataSource":{"table":"orders"}}│
│    > + loading skeleton inside                              │
└────────────────┬────────────────────────────────────────────┘
                 │
                 ▼ DynamicPage detects island sections
┌─────────────────────────────────────────────────────────────┐
│ 3. DynamicPage adds <script type="module">                   │
│    src="/assets/islands/island-client-a7f3b2.js"            │
│    (only if page has island sections)                       │
└────────────────┬────────────────────────────────────────────┘
                 │
                 ▼ Browser loads + executes entry script
┌─────────────────────────────────────────────────────────────┐
│ 4. island-client.tsx: mountIslands()                         │
│    - querySelectorAll('[data-island]')                       │
│    - Looks up component in ISLANDS registry (React.lazy)    │
│    - Preserves SSR skeleton as Suspense fallback            │
│    - createRoot() per marker (NOT hydrateRoot)              │
│    - Wraps in the page's QueryClientProvider + Suspense     │
└────────────────┬────────────────────────────────────────────┘
                 │
                 ▼ React.lazy triggers dynamic import
┌─────────────────────────────────────────────────────────────┐
│ 5. Code Splitting (Bun.build with splitting: true)           │
│    - React, TanStack Query/Table extracted to shared chunks │
│    - Each island loads only the chunks it needs             │
│    - Chunks served from /assets/islands/chunks/*            │
└─────────────────────────────────────────────────────────────┘
```

### Why createRoot() Instead of hydrateRoot()

The implementation uses `createRoot()` (fresh mount) instead of `hydrateRoot()` (hydration). This is intentional:

- **No hydration mismatch risk**: The server renders a loading skeleton, not the final interactive UI. There's no attempt to match server HTML with client output.
- **Simpler mental model**: The skeleton is a placeholder; React replaces it entirely.
- **Suspense fallback**: The original skeleton HTML is preserved as the `<Suspense fallback>`, so users see the skeleton while the island's lazy chunk loads.

**The consequence for every chrome change**: a class, a wrapper or a label changes in BOTH the server-drawn skeleton and the island component. React replaces the skeleton entirely, so markup added to the skeleton alone vanishes after the load, and markup added to the island alone makes the page jump. Put the shared recipe in one module under `src/presentation/design/` that both import.

## File Structure

Only the four load-bearing FILES are named here. The island tree itself is one
directory per component type (`data-table/`, `calendar/`, `filter-bar/`, …)
above a three-rung tier ladder — `runtime/` < `hooks/` < `parts/` — plus the
flat `*-island.tsx` entry points at the root. It moves with every island added,
so it is re-derived rather than transcribed. An earlier revision of this page
listed flat `data-table-island.tsx` / `search-island.tsx` files that had not
existed for a year, and the revision after it named four shared directories
(`_shared/`, `shared/`, `hooks/`, `recipes/`) that W7 of the layout programme
folded into the ladder or into `presentation/design/`.

**The ladder is enforced, and the direction is down.** An island file may import
its own tier and every tier below it, never above; `eslint/boundaries.config.ts`
declares one boundary element type per tier and one `boundaries/dependencies`
rule per tier to say so. The law, and the reason there is no `bus` tier, are in
`.claude/rules/layout.md` → "Island tiers".

```bash
ls -p src/presentation/islands            # one directory per island
```

| File                                                         | Role                                                                             |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| `src/presentation/islands/island-client.tsx`                 | Client entry: discovers `[data-island]` markers, creates a React root per marker |
| `src/presentation/islands/island-registry.ts`                | `ISLANDS` — maps the marker name to its `React.lazy()` component                 |
| `src/presentation/render/registry/island-components.tsx`     | SSR placeholders: emits the `data-island` marker and its skeleton                |
| `src/presentation/render/registry/island-component-types.ts` | `ISLAND_COMPONENT_TYPES` — the BUNDLE GATE (see below)                           |

Two more sit one layer out: `src/presentation/render/page/page-island-detection.ts`
decides whether a page needs the runtime at all, and
`src/infrastructure/server/route-setup/static-assets.ts` builds the bundle and
serves `/assets/islands/*`.

**The island DIRECTORY name and the registry KEY are allowed to differ, and in
two cases they do.** `table` mounts from `data-table/`, and `timeline` from
`timeline/timeline-island.tsx`. The key follows the schema component type; the
file path does not move, because the per-island payload ceilings are keyed by
FILE and renaming a directory silently resets its ceiling to nothing.

## Server-Side: Island Placeholders

### Component Registry (`island-components.tsx`)

When the component registry encounters a `table` section type, it renders an island placeholder instead of a static component:

```tsx
// src/presentation/render/registry/island-components.tsx
export const islandComponents: Partial<Record<Component['type'], ComponentRenderer>> = {
  table: ({ elementProps }) => {
    const islandProps = extractDataTableProps(elementProps)
    const propsJson = JSON.stringify(islandProps)

    return (
      <div
        data-island="table"
        data-island-props={propsJson}
      >
        {/* Loading skeleton — preserved as Suspense fallback */}
        <div
          className="w-full overflow-hidden rounded-lg border ..."
          role="status"
        >
          {/* Toolbar skeleton, header skeleton, row skeletons, pagination skeleton */}
        </div>
      </div>
    )
  },
}
```

Key attributes:

- **`data-island`**: The island type name (must match a key in `ISLANDS` registry)
- **`data-island-props`**: JSON-serialized props passed to the React component

### Script Injection (`PageIslandDetection.ts`)

`DynamicPage` injects the island entry script only for a page that needs it. The
decision lives in `src/presentation/render/page/page-island-detection.ts`, and it is a
**predicate with six branches, not a set membership** — a component can mount an
island through its type, through a marker its renderer emits, or through its
BINDING alone:

```ts
// src/presentation/render/page/page-island-detection.ts (the shape, not the text)
function itemSelfNeedsIslands(item: Component): boolean {
  if (zeroJsDialogNeedsNoRuntime(item)) return false // checked FIRST — see below
  if (ISLAND_COMPONENT_TYPES.has(item.type)) return true // the type set
  if (hasDataIslandProp(item)) return true //             an explicit marker prop
  if (item.dataSource?.mode === 'search') return true //  search-mode binding
  if (bindsToIsland(item)) return true //                 CAP-1 / CAP-2 / P2 / W
  if (isSingleRecordBoundForm(item)) return true
  return ISLAND_ACTION_TYPES.has(action?.type) //         action-driven
}
```

Four things a reader needs, none of which a type set can express:

- **`ISLAND_COMPONENT_TYPES`** (`src/presentation/render/registry/island-component-types.ts`)
  is the **bundle gate**: it decides both whether to BUILD the island bundle and
  whether to inject the `<script>`. A member with no island makes every page
  carrying that type pay for a hydration script that mounts nothing — which is
  why `check-island-drift.ts` asserts `ISLAND_COMPONENT_TYPES ⊆ ISLANDS`.
- **The refusal is checked before the set**, not after. A `collapsible` is a
  member, but one without `hydrate: true` is the browser's own `<details>` and
  mounts nothing, so the early return has to win. Every `dialog` mounts its
  island: `dialog.hydrate` is removed and refused at load (ADR-039 D2r), and
  `collapsible` is the only component left that takes `hydrate`. The helper
  keeps its older name, `zeroJsDialogNeedsNoRuntime`, from when a dialog could
  opt out.
- **`bindsToIsland` covers the four types whose island-ness is decided by their
  binding**, so they can never appear in the set: a client-fetching data-bound
  `list` (CAP-1), a `record-field` self-bound to a system detail endpoint
  (CAP-2), a `sidebar` with a FETCHED group (P2), and a `command-palette` in
  search mode (W).
- **This file must agree with `render-page.tsx#selfNeedsIslands`.** The two
  failure modes are symmetrical and both silent: a bundle built with no script
  tag leaves a dead skeleton; a script tag with no bundle 404s.

Read the live sets rather than a snippet — neither is quotable, and both move:

```bash
bun -e 'const m = await import("./src/presentation/render/registry/island-component-types.ts"); console.log([...m.ISLAND_COMPONENT_TYPES].sort().join(" "))'
```

Pages that need no island load no island JavaScript at all.

## Client-Side: Island Mounting

### Island Client (`island-client.tsx`)

The entry point that discovers and mounts all islands on a page:

```tsx
// src/presentation/islands/island-client.tsx
import { createRoot } from 'react-dom/client'
import { ISLANDS } from './island-registry'

function mountIslands(): void {
  const markers = document.querySelectorAll<HTMLElement>('[data-island]')

  markers.forEach((el) => {
    const type = el.dataset.island
    if (!type || !(type in ISLANDS)) return

    const Component = ISLANDS[type]
    const props = parseIslandProps(el.dataset.islandProps)
    if (!props) return

    // Preserve the SSR skeleton as Suspense fallback
    const fallbackHtml = el.innerHTML
    const fallback = <div dangerouslySetInnerHTML={{ __html: fallbackHtml }} />

    const root = createRoot(el)
    root.render(
      <IslandWrapper
        Component={Component}
        props={props}
        fallback={fallback}
      />
    )
  })
}

// Mount when DOM is ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', mountIslands)
} else {
  mountIslands()
}
```

### IslandWrapper

Each island is wrapped in its own `Suspense` boundary, over the one `QueryClient` the page shares:

```tsx
export function IslandWrapper({ Component, props, fallback }) {
  return (
    <QueryClientProvider client={getPageQueryClient()}>
      <Suspense fallback={fallback}>
        <Component {...props} />
      </Suspense>
    </QueryClientProvider>
  )
}
```

### Island Registry (`island-registry.ts`)

A static map from MARKER NAMES to lazy React components:

```tsx
// src/presentation/islands/island-registry.ts — the shape
export const ISLANDS: Record<string, React.ComponentType<any>> = {
  table: lazy(() => import('./data-table/island/data-table-island')), // key ≠ directory, deliberately
  chart: lazy(() => import('./chart/chart-island')),
  // …
}
```

`React.lazy()` enables automatic code splitting when combined with
`Bun.build({ splitting: true })`. Each island and its unique dependencies are
extracted into separate chunks.

**`ISLANDS` is strictly larger than `ISLAND_COMPONENT_TYPES`, and that asymmetry
is deliberate.** The type set covers top-level component TYPES only, while the
registry also holds nested, enhancement and chrome islands that no `type:`
literal ever names — `sidebar-groups`, `sidebar-badge`, `admin-spa-nav`,
`presence-indicator`. So only `ISLAND_COMPONENT_TYPES ⊆ ISLANDS` is gated; the
reverse is not a finding.

Every value is a `lazy`, but for the types in `PRIORITY_ISLAND_LOADERS` that
wrapper is the mount-time FALLBACK rather than the path taken:
`preloadIslandsWithin` has already awaited those loaders, so the mounter uses the
resolved component and never reaches the Suspense path. The `lazy` still matters
for them, because it is what a LATER scan falls back to — a tabs panel committing
its markers, an admin SPA content swap — so a marker discovered after the preload
pass mounts instead of being dropped.

**Do not `import` this module to count it.** It pulls the island tree, which
touches `document`, so a Bun one-liner throws `document is not defined`. That is
why `check-island-drift.ts` PARSES the file, and why no count appears on this
page: `Island Drift` inside `bun run quality` prints the live figures on every
run.

## Bundle Building (`static-assets.ts`)

### Build Process

Island bundles are built on first request and cached for the process lifetime:

```typescript
// src/infrastructure/server/route-setup/static-assets.ts
export const buildIslands = (() => {
  let cachedPromise: Promise<IslandBuildResult> | undefined

  return (): Promise<IslandBuildResult> => {
    if (cachedPromise) return cachedPromise

    cachedPromise = (async () => {
      const result = await Bun.build({
        entrypoints: ['.../islands/island-client.tsx'],
        outdir: ISLAND_OUT_DIR, // tmpdir()
        target: 'browser',
        format: 'esm',
        splitting: true, // Code splitting for lazy imports
        minify: isProduction,
        naming: {
          entry: '[name]-[hash].js', // island-client-a7f3b2.js
          chunk: 'chunks/[name]-[hash].js', // chunks/data-table-island-c4d5e6.js
        },
      })
      // ...extract entry filename from build output
      return { entryFile }
    })()

    return cachedPromise
  }
})()
```

### Route Serving

All island files are served from `/assets/islands/*`:

```typescript
export function setupIslandRoutes(honoApp: Hono): Hono {
  return honoApp.get('/assets/islands/*', async (c) => {
    const relativePath = c.req.path.replace('/assets/islands/', '')
    const filePath = join(ISLAND_OUT_DIR, relativePath)
    const file = Bun.file(filePath)

    if (await file.exists()) {
      return new Response(file, {
        headers: {
          'Content-Type': 'application/javascript',
          'Cache-Control': 'public, max-age=31536000, immutable',
        },
      })
    }
    return c.notFound()
  })
}
```

The content-hash in filenames (`[name]-[hash].js`) enables aggressive caching with `immutable`.

## Per-Island Isolation

Each island gets its own React root, and all of them share the page's one QueryClient:

- **Independent React roots**: One island crashing doesn't affect others
- **One QueryClient per page** (`getPageQueryClient`, `src/presentation/islands/runtime/query-client.ts`): two islands reading the same thing send one request, and a write refreshes every island that shows what it changed
- **No shared React context**: Islands coordinate through explicit events

## Cross-Island Communication

Islands communicate via `CustomEvent` on the document. This pattern decouples islands while allowing coordination.

### Publishers send on a channel:

A page control that narrows data — a `search-input` with
`publishes: { bindTo, param }`, a facet `select`, a `filter-bar` — publishes its
value on a named CHANNEL. A React-island publisher goes through
`publishOnChannel` in `src/presentation/islands/runtime/shared-filter-publish.ts`,
which records the contribution for late subscribers, mirrors it in the page
address when the declaration opts in, and dispatches the event:

```typescript
// src/presentation/islands/runtime/shared-filter-publish.ts
document.dispatchEvent(
  new CustomEvent('island:system-query', { detail: { sourceId: wire.bindTo, params } })
)
```

An island-less control publishes the same event from the global vanilla runtime:
a `search-input`'s SSR `<input>` carries `data-publishes-*` attributes that
`src/presentation/islands/runtime/search-input-publisher.ts` reads (a native
`select` does the same through `native-select-publisher.ts`), and a subscriber
mounting late reads the held value back off those attributes.

### Subscribers listen through shared hooks:

The listener is NOT inlined in each island. A component subscribed to a channel
(`dataSource.bindTo` + `sharedFilter: {}`) reads it through
`src/presentation/islands/hooks/use-shared-filter.ts`, over
`subscribeSharedFilter` in `src/presentation/islands/runtime/shared-filter-channel.ts`,
which owns the `addEventListener` / `removeEventListener` pair and MERGES the
contributions arriving on one channel so several controls can each add their own
`param` to the same request. The channel name, not a
control's id, is what pairs publishers with subscribers, so several
control+table groups share a page without interference.

`island:system-query` is the untyped, document-level half of cross-island messaging.
The typed bus — `sovrium:crud-success`, `sovrium:open-drawer` — and the reasons
it exists are in
[ADR-017](../decisions/017-cross-island-event-bus.md).

## Two Island Types, Illustrated

Two of the registry's entries, as worked examples of the two ends of the range —
a heavy data island and a trivial enhancement one. This is **not** the inventory;
run the command in _Script Injection_ above for the live set.

### `table` — Interactive Data Table

**Directory**: `src/presentation/islands/data-table/`, mounted from
`data-table/island/`

Features:

- Server-side pagination and sorting via Hono RPC client
- Narrowed by page controls published on a shared-filter channel (a `table` draws no toolbar or search box of its own)
- Row selection (single/multiple modes)
- Configurable columns with format support (currency, dates, percentages, yes/no)
- Conditional cell styling
- Auto-generated columns when no explicit config provided
- Loading skeletons during data fetch
- Configurable row height (short/medium/tall), striping, borders

### `search-input` — Debounced Search

**Files**: `src/presentation/render/elements/search-input-renderers.tsx` (SSR) +
`src/presentation/islands/runtime/search-input-publisher.ts` (vanilla publisher)

Features:

- Debounced input (configurable delay, default 300ms)
- Publishes its value on the channel named by `publishes.bindTo`, under `publishes.param`
- Clear button
- Accessible with aria-label

## How to Add a New Island

1. **Create the component** in `src/presentation/islands/`:

   ```tsx
   // src/presentation/islands/my-widget/my-widget-island.tsx
   interface MyWidgetProps {
     readonly someConfig: string
   }

   export default function MyWidgetIsland({ someConfig }: MyWidgetProps) {
     // Interactive React component — runs only on client
     return <div>...</div>
   }
   ```

2. **Register it** in `src/presentation/islands/island-registry.ts`:

   ```tsx
   export const ISLANDS = {
     table: lazy(() => import('./data-table/island/data-table-island')),
     'search-input': lazy(() => import('./search-island')),
     'my-widget': lazy(() => import('./my-widget/my-widget-island')), // Add here
   }
   ```

3. **Add the SSR placeholder** in `island-components.tsx`:

   ```tsx
   export const islandComponents = {
     // ...existing entries
     'my-widget': ({ elementProps }) => {
       const propsJson = JSON.stringify({ someConfig: elementProps.someConfig })
       return (
         <div
           data-island="my-widget"
           data-island-props={propsJson}
         >
           {/* Loading skeleton */}
           <div className="animate-pulse ...">Loading...</div>
         </div>
       )
     },
   }
   ```

4. **Open the bundle gate** — add the type to `ISLAND_COMPONENT_TYPES` in
   `src/presentation/render/registry/island-component-types.ts`, so the bundle gets built
   and the `<script>` tag injected. Skip this and the SSR skeleton renders and
   sits there forever, with nothing red: the marker is emitted, no runtime ever
   arrives to mount it. This step is for a top-level component TYPE only — an
   island reached through a binding instead (see _Script Injection_ above) is
   wired in `PageIslandDetection.ts` and `render-page.tsx#selfNeedsIslands`,
   which must be changed together.

5. **Run `bun run quality`.** `Island Drift` checks all three directions —
   marker→island, island→marker, and type→island — and the `Island Payload
Budget` gate weighs the new chunk. Budget the mount cost, not the entry
   file: `island-entry.js` never holds island code.

## Integration with Existing Stack

```
┌─────────────────────────────────────────────────────────────┐
│ PRESENTATION LAYER                                           │
│  ┌────────────────────────────────────────────────────────┐ │
│  │ Server-Side (Hono + renderToString)                    │ │
│  │  - Renders ALL sections to HTML                        │ │
│  │  - island-components.tsx creates data-island markers   │ │
│  │  - DynamicPage injects <script> for island entry       │ │
│  └────────────────────────────────────────────────────────┘ │
│  ┌────────────────────────────────────────────────────────┐ │
│  │ Client-Side (island-client.tsx + React.lazy)           │ │
│  │  - createRoot() per island (independent React roots)   │ │
│  │  - One QueryClient per page, one Suspense per island   │ │
│  │  - Cross-island communication via CustomEvent          │ │
│  │  - Static sections: zero JavaScript                    │ │
│  └────────────────────────────────────────────────────────┘ │
│  ┌────────────────────────────────────────────────────────┐ │
│  │ Build (Bun.build in static-assets.ts)                  │ │
│  │  - Entry: island-client.tsx                            │ │
│  │  - splitting: true → shared React/TanStack chunks      │ │
│  │  - Output: /assets/islands/island-client-[hash].js     │ │
│  │  - Cached for process lifetime (one build per start)   │ │
│  └────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────┘
                         │
                         ▼ Islands fetch data via Hono RPC client
┌─────────────────────────────────────────────────────────────┐
│ API ROUTES (Hono + zValidator)                               │
│  - /api/tables/:tableId/records (pagination, sort, search)  │
│  - Islands call API directly from browser (no SSR fetch)    │
└─────────────────────────────────────────────────────────────┘
                         │
                         ▼
┌─────────────────────────────────────────────────────────────┐
│ APPLICATION + DOMAIN + INFRASTRUCTURE LAYERS                 │
│  - Effect.gen programs for use cases                        │
│  - Pure domain validation                                   │
│  - Drizzle ORM for database access                          │
└─────────────────────────────────────────────────────────────┘
```

## Best Practices

### Component Design

1. **JSON-serializable props only**: Island props are passed via `data-island-props` JSON attribute. No functions, class instances, or circular references.
2. **No server-only code**: Island components run in the browser. Use API calls (Hono RPC client) for data fetching, not direct database access.
3. **Default export**: Island components must use `export default` for `React.lazy()` compatibility.
4. **Kebab-case naming**: Files use `my-component-island.tsx`, registry keys use `'my-component'`.

### Performance

1. **Minimize island scope**: Wrap the smallest interactive unit, not entire page sections.
2. **Leverage code splitting**: `Bun.build({ splitting: true })` automatically extracts shared dependencies (React, TanStack) into reusable chunks.
3. **Loading skeletons**: Always provide meaningful skeletons in island-components.tsx — they're visible during chunk loading.
4. **Import small modules**: the bundler ships a whole module, not the one export you use. Keep a helper an island imports in a module free of any `effect` import and of large top-level constants. Nearly every module of `src/domain/models/api/` imports `effect`, so take its types with `import type`, or put the value in a dependency-free sibling as `batch-read-paths.ts` does. Never import a package as a namespace read by a computed name (`icons[name]`): nothing can be dropped from it. Resolve such a value on the server and pass it as a prop.

### Cross-Island Communication

1. **Publish through `publishOnChannel`** from an island: dispatching `island:system-query` by hand skips the late-join record and the address mirror.
2. **Pair by channel**: publishers and subscribers meet on `bindTo`; several controls on one channel each contribute their own `param`.
3. **Keep events simple**: Event detail is plain serializable data (`{ sourceId: string, params: Record<string, string> }`).
4. **Clean up listeners**: Always return cleanup functions from `useEffect` event handlers.

## Common Pitfalls

**Non-serializable props**: Functions and class instances can't be passed through `data-island-props`.

```tsx
// BAD: Function in props
<div data-island-props='{"onSort": ...}' />

// GOOD: Configuration that the island interprets
<div data-island-props='{"sortable": true}' />
```

**Forgetting to register**: adding a component file without updating all three
locations — `ISLANDS`, `island-components.tsx`, and `ISLAND_COMPONENT_TYPES` —
fails silently, in a different way per omission. No `ISLANDS` entry:
`mountIslandsWithin` skips any marker whose name is not `in ISLANDS`, so the
skeleton renders and the interactive component never appears. No marker: the
registry entry is a lazy import and a chunk that nothing can ever mount. No
type-set entry: no script tag, no bundle, dead skeleton. `Island Drift` in
`bun run quality` catches the first two and the third in the
`ISLAND_COMPONENT_TYPES ⊆ ISLANDS` direction.

**Server-only code in islands**: Islands run in the browser — no `Bun.file()`, no `bun:sql`, no `process.env` (except via build-time injection).

**Shared state assumptions**: Islands don't share a React context. They share the page's QueryClient; anything else goes through a CustomEvent.

**A static import of `island-client`**: the entry ends in a top-level `await`, so a browser module it reaches that imports it back statically makes a cycle that never settles. No error is raised and no island mounts. Reach it through `import('@/presentation/islands/island-client')`, as `spa-nav-controller.ts` does. In the registry, a static island import has another cost: every page that has any island downloads it.

**Choosing a form on an optional field**: an island that can draw several forms picks one from a prop the server renderer always sends (`auth-form` reads `strategy`), never from an optional config field. A valid config that omits the field makes the browser draw another form than the one the server sent, with no error.

**A function shared with an inline script**: the release binary is minified and renames functions, so a script that calls a function by its declared name throws `ReferenceError` there and nowhere else. Write `var fn = ${String(fn)}` in the script and call `fn`; the function must use nothing from its module's scope. Test it as `form-runtime-pending.test.ts` does: build with `Bun.build({ minify: true })`, then evaluate the emitted script.

## Future Enhancements

### Completed (Phase 1)

- [x] Server-side island markers with loading skeletons
- [x] Client-side mounting via `createRoot()` + `React.lazy()`
- [x] Code splitting with `Bun.build({ splitting: true })`
- [x] Registry-based island configuration
- [x] One QueryClient shared by the page's islands
- [x] Cross-island communication (`CustomEvent`)
- [x] Data table island with pagination, sorting, filtering, selection
- [x] Search island with debounced cross-island events

### Phase 2: Advanced Features

- [ ] **Partial Hydration**: Mount islands on interaction (not immediately on load)
- [ ] **Island Preloading**: `<link rel="modulepreload">` for above-fold islands
- [ ] **Island Analytics**: Track which islands are actually used per page
- [ ] **Streaming SSR**: Stream island placeholders as they become ready
- [ ] **Island Composition**: Nested islands with independent lifecycles

### Phase 3: Developer Experience

- [ ] **Island DevTools**: Visualize island boundaries in browser
- [ ] **Hot Module Replacement**: Update islands without full page reload
- [ ] **Bundle Analysis**: Per-island size reporting in build output
- [ ] **Per-app caching**: Cache compiled bundles per app schema (currently one global build)

## References

- **Islands Architecture concept**: https://jasonformat.com/islands-architecture/
- **React.lazy**: https://react.dev/reference/react/lazy
- **Bun.build**: https://bun.sh/docs/bundler
- **Layer-Based Architecture**: `@docs/architecture/layer-based-architecture.md`
- **React Integration**: `@docs/infrastructure/ui/react.md`
- **TanStack Table**: `@docs/infrastructure/ui/tanstack-table.md`
- **TanStack Query**: `@docs/infrastructure/ui/tanstack-query.md`
- **Hono SSR**: `@docs/infrastructure/framework/hono.md`
