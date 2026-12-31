# Islands data fetching — TanStack Query for reads, bespoke only for streams

**Status**: in force for new code. The bespoke reads that remain are held back by a measured bundle cost, not by choice — see
[The query-observer chunk cost](#the-query-observer-chunk-cost).

**Scope**: every network read and write made from browser code under
`src/presentation/islands/`. Server rendering, SSR data resolution and the HTTP routes are out of
scope; how an island mounts is [islands-architecture.md](./islands-architecture.md).

---

## Where this is going: the page data plan and the write-refresh contract

The rule below (TanStack Query for reads, on the page's shared client) stays. The data-loading
programme ([ADR-067](../decisions/067-engine-owns-data-loading-page-data-plan.md),
[ADR-068](../decisions/068-write-refresh-contract-and-engine-navigation.md)) narrows what an
island may read and how it learns about writes. Each step lands with its wave; until then, do not
add a new instance of the old way.

| Today                                                                                                                   | Target                                                                                                                                                                                                                  | Wave                                                       |
| ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| An island reads at mount, even what the server already drew (the KPI reads its figure twice)                            | The island seeds the shared client from the page-level data payload and does not fetch at mount; only interaction reads (filter, sort, page, search) are its own                                                        | 1 for the KPI and the view-bound list, 2a for every island |
| One request per question; identical questions merged in flight (`runtime/coalesced-read.ts`)                            | Reads issued in the same tick go together through `POST /api/reads`                                                                                                                                                     | 1                                                          |
| A raw `useQuery` with a hand-built key                                                                                  | Every query goes through `runtime/planned-query.ts` and declares `meta: { reads, class }`; a raw `useQuery` in an island is a lint error                                                                                | 1b                                                         |
| A write calls `invalidateQueries` on the keys it guesses, or the bus event `sovrium:crud-success`; only the grid reacts | Every write ends in `applyWrite`, which patches row lists by id and re-reads derived elements in one batch; `setQueryData` and `invalidateQueries` outside the runtime are a lint error; the bus event becomes an alias | 1b                                                         |
| Refresh on focus and a 60 s stale time                                                                                  | Writes from this page through `applyWrite`; writes from other users through row events on the page connection                                                                                                           | 1b, 3                                                      |

So the examples below that call `useQuery` and `invalidateQueries` directly describe the shape
of today's code, not the target: new island code follows `.claude/rules/data-loading.md` §4.
The lists of bespoke reads further down drain into the same target.

## Rationale

Islands had two data stacks. TanStack Query served 41 files; about 16 islands rolled their own
`useEffect` + `fetch` + `useState` (`hooks/use-mark-read.ts`, `navigation/use-notification-feed.ts`,
`disclosure/use-tab-count.ts`, `comments/use-thread-read-state.ts`, …), and two of them kept a
module-level `{ cached, pending }` cache around the same `fetch('/sovrium-search/index.json')`
with the same error text. A bespoke read gets none of what the shared stack already gives:

- **one request per question across the page** — every island shares the page's one
  `QueryClient` (`islands/runtime/query-client.ts`, `getPageQueryClient`), so four KPI tiles over
  one endpoint send one request, and a write through one island refreshes every other island
  showing the same data;
- **cancellation** when the island unmounts, so a late response never writes into a dead
  component;
- **deduplicated retries, stale time and refetch-on-focus**, configured once;
- **one loading/error/empty vocabulary** the view-state components are built against.

A bespoke read reimplements a subset of that, differently each time, and the differences are the
bugs: a race between two `useEffect` fetches, a module cache that never invalidates, an error that
never reaches the island's error state.

## The rule

**A request/response read or write goes through TanStack Query** — `useQuery` for a read,
`useMutation` (with `invalidateQueries` on the keys it changes) for a write — on the page's shared
client. A module-level cache is never written by hand: the query cache IS the cache.

**Bespoke `useEffect` code is reserved for a STREAM**: something that is not one request answered
once —

- Server-Sent Events / `EventSource` (`hooks/use-realtime-subscription.ts`, presence);
- a streamed `fetch` body read chunk by chunk (`ai-chat-island/chat-stream-client.ts`,
  `stream-turn.ts`);
- a WebSocket, a `BroadcastChannel`, a timer-driven poll whose cadence is the feature.

A stream may still WRITE its results into the query cache (`queryClient.setQueryData`) so the
readers of the same data stay one source of truth.

```tsx
// ✅ a read
const thread = useQuery({
  queryKey: ['comments', tableId, recordId],
  queryFn: async ({ signal }) => {
    const response = await fetch(`/api/tables/${tableId}/records/${recordId}/comments`, { signal })
    if (!response.ok) throw new Error(`comments: ${response.status}`) // reaches the query's error state
    return response.json()
  },
})

// ✅ a write that refreshes every reader of that data
const markRead = useMutation({
  mutationFn: (id: string) => fetch(`/api/notifications/${id}/read`, { method: 'POST' }),
  onSuccess: () => queryClient.invalidateQueries({ queryKey: ['notifications'] }),
})

// ❌ a bespoke read: no sharing, no cancellation, no shared states
const [data, setData] = useState()
useEffect(() => {
  fetch(url)
    .then((r) => r.json())
    .then(setData)
}, [url])

// ❌ a hand-written module cache beside the query cache
let cached: Index | undefined
let pending: Promise<Index> | undefined
```

## Query keys

`[<slug>, …ids, …params]` — the feature slug first (the same 22 the layout law uses), then the
identifiers, then the parameters, so `invalidateQueries({ queryKey: ['tables', tableId] })`
reaches every read of that table and nothing else. A key is data: no functions, no class
instances.

## The query-observer chunk cost

Measured by W2-E on 2026-10-29. `QueryClientProvider` and the page client are in every page's
EAGER closure, but `useQuery` / `useMutation` and the `QueryObserver` behind them are NOT: they
live in a shared lazy chunk. A small lazy island that does not already use a query therefore pays
**about 8 KB the first time it calls `useQuery`**, and for most of the islands still holding a
bespoke read that alone exceeds their mount ceiling (`Island Payload Budget`). Moving the
observer into the eager closure instead is not free either: the eager closure has about 400 B of
headroom. Read today's figures off the gate, not off this paragraph.

**Migrated by W2-E** — the islands that already carried the query chunk, or had the room:

- the dialog's typed-confirm session (`islands/overlays/dialog-actions.tsx`), now the shared
  `['session-user']` query;
- the notification feed (`islands/navigation/use-notification-feed.ts`); its realtime connection
  stays a stream and refetches the query on each change frame;
- the chat's conversation list (the AI chat island's switcher);
- the comment thread's read mark (`islands/comments/use-thread-read-state.ts`), a `useMutation`.

The notification bell island sits at **14,971 of its 15,000 B** ceiling after that migration —
the next byte it gains needs a stated raise.

**Kept bespoke until the cost moves** — each migrates once either its mount ceiling is raised with
a stated reason, or the query observer moves into a shared or eager chunk:

- the sidebar badge count;
- the sidebar groups and the disclosure state;
- the search-list read;
- the tabs count (`disclosure/use-tab-count.ts`).

**Kept bespoke by design** — not request/response reads the query cache should own:

- the page-search index, shared with the vanilla (non-React) runtime, which cannot reach the
  query cache;
- the HTML-partial loaders: they fetch markup to mount, not data to render;
- the read-mark beacon, which is a fire-and-forget stream of marks, not a read;
- `latestSessionUser()`, a `globalThis` share between islands of the session the page already
  resolved — not a request of its own.

## Hand-written fetch

**An island never READS with a hand-written `fetch(`.** A read goes through `usePlannedQuery`
(`islands/runtime/planned-query.ts`), which declares what it reads so a write refreshes it
(DEC-1667), or comes from the props the server drew (`.claude/rules/data-loading.md` L2). A
hand-written read says nothing: a write on the page leaves it stale, and the page data plan
cannot count it. The transport under `islands/runtime/` is the one place a raw `fetch` belongs.
A plain read transport there, shared by the islands that read, may cost each of them ONE chunk in
`Island Payload Budget`'s count (ruled 2026-12-05): it imports nothing, so it adds a parallel
request at a level the island already loads, never a step of its import waterfall, and it is
cached once for all of them. Keep it its own module: put into `coalesced-read.ts` or
`planned-query.ts`, its bytes reach every island that imports those, and the measured result was
worse on both chunks and bytes. The raise is a dated hand edit of the chunk-count baseline.

```ts
// ✅ a planned read
const count = usePlannedQuery({
  queryKey: ['comments', table, recordId, 'count'],
  queryFn: () => readJson(countUrl(table, recordId)),
  meta: { reads: [table], class: 'derived' },
})

// ❌ a hand-written read in an effect
useEffect(() => {
  void fetch(countUrl(table, recordId))
    .then((r) => r.json())
    .then(setCount)
}, [table, recordId])
```

A WRITE is not this section's business: it goes through the write primitive and `applyWrite`
(`write-refresh-contract.md`), held by `sovrium/no-hand-cache-write`. A stream (an SSE turn) is
read by its own runtime helper, not by a component.

## Enforcement

| Rule                                                     | Held by                                                                                                                                                        | Status                                                                                                                         |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| A TanStack read goes through the wrapper                 | `sovrium/planned-query-only`                                                                                                                                   | ENFORCING, frozen sites in `eslint-suppressions.json`                                                                          |
| No hand-written read `fetch(` outside `islands/runtime/` | `sovrium/no-island-read-fetch` (`eslint/rules/no-island-read-fetch.ts`): a global `fetch` with no init, an init without `method`, or `method: 'GET' \| 'HEAD'` | ENFORCING since 2026-12-05 (ADR-072), its sites frozen when it landed; the island read drain moves each onto `usePlannedQuery` |
| A write refreshes through `applyWrite`                   | `sovrium/no-hand-cache-write`                                                                                                                                  | ENFORCING, frozen                                                                                                              |

What the fetch rule cannot read it leaves alone: an init held in a variable, a spread with no
`method`, a computed method. Those are review. W2-E migrated 5 bespoke reads and stopped at the
chunk cost below; the reads that remain are the frozen list, and a new one fails.

## Common pitfalls

- **Server state in `useState`.** Copying `data` from a query into local state freezes it; derive
  from the query result instead.
- **A per-island `QueryClient`.** `new QueryClient()` in an island defeats the sharing that is the
  point. Islands read `getPageQueryClient()` through the provider `island-client.tsx` mounts;
  `createIslandQueryClient()` is for server-side renders only.
- **`pagination` over an endpoint that ignores it.** The grid leaves paging to the server
  (`manualPagination`) and never slices what it receives. Before declaring `pagination` on a table bound
  to an endpoint, check that the endpoint honours `page` and `limit`; one that ignores them draws every
  row under a pager that claims to show the first page only.
- **Effect in the browser.** Client code uses TanStack Query and `fetch`; Effect runs server-side
  only (the browser bundle budget, and one runtime per process). The older
  [client-state-management.md](./client-state-management.md) examples that wrap a fetcher in
  `Effect.runPromise` predate that decision and are not a pattern to copy.

## Related

- [islands-architecture.md](./islands-architecture.md) — how an island mounts
- [sse-streaming.md](./sse-streaming.md) — the server half of a stream
- [ecoconception.md](./ecoconception.md) — R2, why new client code prefers existing islands
