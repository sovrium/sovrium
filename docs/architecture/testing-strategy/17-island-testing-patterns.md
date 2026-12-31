# Island Testing Patterns

## Overview

Sovrium uses a "progressive enhancement" island architecture where the server renders HTML skeletons with `[data-island]` markers, and client-side JavaScript mounts React components into those markers. This creates specific testing challenges because:

1. **`createRoot()` replaces SSR content** — Islands use `createRoot()` (not `hydrateRoot()`), meaning the SSR skeleton is completely replaced by the React component tree.
2. **Timing gap** — Between SSR render and React mount, the DOM contains non-interactive HTML.
3. **Multiple submission models** — Different CRUD operations use different async/sync patterns.

## Island Readiness Signal

### `data-island-ready` Attribute

Once the island's component has rendered, its container element receives:

```html
<div
  data-island="crud-form"
  data-island-ready="true"
>
  <!-- React component tree -->
</div>
```

The attribute is set by `IslandReadySignal` (`src/presentation/islands/runtime/island-ready-signal.tsx`),
an effect rendered beside the component **inside** the `<Suspense>` boundary, so it cannot commit
while the boundary still shows its fallback.

**Wait on `data-island-ready`, never on `data-island-mounted`.** The mounter sets
`data-island-mounted` when it starts the mount, and at that point the server's skeleton is still
what is drawn: a click lands on inert markup and a computed style is the skeleton's.

### `waitForIslandReady()` Helper

```typescript
import { waitForIslandReady } from '@/specs/fixtures/island'

test('interacts with island', async ({ page, startServerWithSchema }) => {
  await startServerWithSchema({/* ... */})
  await page.goto('/posts/create')
  await waitForIslandReady(page) // Wait for island mount
  // Now safe to interact with island UI
  await page.locator('[name="title"]').fill('Hello')
})
```

**When to use**: After every `page.goto()` that loads a page with islands, BEFORE interacting with island UI (clicking buttons, filling forms, reading values).

**When NOT to use**: Permission tests where the section is hidden via SSR `display: none`. The island never mounts for hidden sections, so `waitForIslandReady` would time out.

## Submission Model Reference

| Operation                              | Model            | Mechanism                                                                      | Sync Point for Tests                                           |
| -------------------------------------- | ---------------- | ------------------------------------------------------------------------------ | -------------------------------------------------------------- |
| **Create**                             | Async fetch      | TanStack Query mutation -> 500ms delay -> `location.assign()`                  | `await expect(page).toHaveURL(...)`                            |
| **Update**                             | Native form POST | `<form method="POST">` -> server 302 redirect                                  | `await page.waitForLoadState('load')`                          |
| **Delete (no confirm, with redirect)** | Native form POST | `<form method="POST">` -> server 302 redirect                                  | `await expect(page).toHaveURL(...)`                            |
| **Delete (no confirm, no redirect)**   | Async fetch      | TanStack Query mutation -> shows "deleted" text                                | `await expect(page.locator('body')).toContainText(/deleted/i)` |
| **Delete (with confirm)**              | Async fetch      | Confirm click -> TanStack Query mutation -> 500ms delay -> `location.assign()` | `await expect(page).toHaveURL(...)`                            |

## Assert UI Before DB Rule

**Always wait for a visible UI state change before querying the database.** UI assertions act as implicit synchronization points.

### Correct Pattern

```typescript
// Click triggers async mutation
await page.locator('#delete-btn button').click()

// FIRST: Wait for UI to confirm the operation completed
await expect(page).toHaveURL('/posts') // or:
// await expect(page.locator('body')).toContainText(/deleted/i)

// THEN: Query database to verify persistence
const result = await executeQuery('SELECT deleted_at FROM posts WHERE id = 1')
expect(result.rows[0].deleted_at).not.toBeNull()
```

### Incorrect Pattern

```typescript
// Click triggers async mutation
await page.locator('#delete-btn button').click()

// BAD: Query database immediately — mutation may still be in-flight!
const result = await executeQuery('SELECT deleted_at FROM posts WHERE id = 1')
// This may fail intermittently because the async fetch hasn't completed yet

await expect(page).toHaveURL('/posts') // Too late — DB query already ran
```

### Native Form POST Exception

For native `<form method="POST">` submissions (update, delete-with-redirect), Playwright's `click()` waits for the navigation to start. However, add `await page.waitForLoadState('load')` before DB queries to ensure the server has fully processed the request:

```typescript
await page.locator('#edit-post-form button[type="submit"]').click()
await page.waitForLoadState('load') // Ensures server processed the POST
const result = await executeQuery('SELECT title FROM posts WHERE id = 1')
```

## Permission Tests

Permission-gated sections are hidden at SSR level via `display: none` on the section container. The island never mounts for hidden sections.

```typescript
// NO waitForIslandReady needed — SSR handles visibility
await page.goto('/posts/1')
await expect(page.locator('#delete-post-btn button')).toBeHidden()
```

## Regression Test Structure

When a regression test consolidates multiple @spec tests that use different schema configurations, structure the test with **separate schema groups**:

```typescript
test('REGRESSION: full workflow', { tag: '@regression' }, async ({ ... }) => {
  // Group 1: Schema with confirm dialog
  await test.step('Setup Group 1', async () => {
    await startServerWithSchema({ /* confirm: true */ })
  })
  await test.step('Test confirm UI', async () => { /* ... */ })

  // Group 2: Schema without confirm
  await test.step('Setup Group 2', async () => {
    await startServerWithSchema({ /* no confirm */ })
  })
  await test.step('Test direct delete', async () => { /* ... */ })
})
```

Each @spec test's schema configuration must be faithfully reproduced in the regression test. Never combine incompatible schema configs into a single group.

## Island Types and Loading Strategy

Every island is a `React.lazy` in `src/presentation/islands/island-registry.ts`. What differs is when its chunk resolves:

| Loading                                                                                       | Examples                                  | When `data-island-ready` appears                                            |
| --------------------------------------------------------------------------------------------- | ----------------------------------------- | --------------------------------------------------------------------------- |
| **Priority**: listed in `PRIORITY_ISLAND_LOADERS`, chunk awaited before the mount pass        | `crud-form`, `auth-form`, `record-picker` | With the mount pass, which commits the component inside `flushSync`         |
| **Lazy**: everything else, the server skeleton stays drawn as the Suspense fallback meanwhile | `table`, `search-list`                    | After the chunk has loaded and the component has rendered, later than mount |

Either way `data-island-ready` means the component itself is rendered, so one wait covers both. A display island far below the fold does not mount until it comes near the screen, nor the AI chat until it is first hovered, focused or typed in; `waitForIslandReady` brings such a host into reach, a bare wait on `[data-island-ready]` times out.

## Visual Baselines for Islands

**Island theming specs assert with computed-style and locator assertions** (`toHaveCSS`,
`getByRole` + accessible name, visibility). Pixel and ARIA baselines live only in the gated
baselines files (`specs/theming/baselines.spec.ts`, `specs/design-system/**/baselines.spec.ts`;
see [19 — Per-Platform Snapshots](19-per-platform-snapshots.md)), which settle every island
with `settleForSnapshot` (each `[data-island]` carrying `data-island-ready`) before capturing.

Two things to keep straight:

- **Hydration is the gate on what a baseline can target.** A screenshot has
  to capture the client-mounted island rather than the gray SSR skeleton, so the island type
  must reach the hydration bundle — otherwise a single-component page never emits it and the
  island never mounts. Read the membership off
  `src/presentation/render/registry/island-component-types.ts`; do not copy a list into this document,
  as the previous one had already drifted. Note the subtlety its doc-comment records:
  `ISLAND_COMPONENT_TYPES` covers component types triggered by their top-level `type` field,
  while **search-mode sections (`dataSource.mode === 'search'`) and form sections with
  auth/crud actions are detected separately by the same call-sites** and also hydrate. This
  document previously listed `search-list` as a member of the set — it is not one, and never
  was; it reaches the runtime by the search-mode path.
- **Console specs never pixel-baseline an island.** A `specs/admin/console/` spec that renders an
  island asserts the island's behavior, never its pixels. That rule forbids rather than
  requires, so it stays in force. See
  [19 — Per-Platform Snapshots](19-per-platform-snapshots.md) § Business-app and admin
  surfaces.

The per-platform `-darwin`/`-linux` lifecycle, the `@regression`-only placement rule, and the
rejected single-canonical-image alternative are preserved as the rebuild reference in
[19 — Per-Platform Snapshots](19-per-platform-snapshots.md).
