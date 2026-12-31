# Public-pages search

> **Feature Area**: Pages — Public-pages search (Sovrium-native indexer)
> **Activation**: Schema-only — add a `type: 'search-input'` component with `scope: page` to any page
> **E2E Specs**: `specs/pages/public-search/index/`
> **Related**: [Search](../search/index.md) (searches the records of a table — different feature, different layer)

---

## Overview

A site-wide search component that indexes **public pages** (`access` missing or `access: 'all'`) at `sovrium build` time AND at `sovrium start` boot. Indexed corpus is shipped as a JSON file (plus a tiny JS runtime) under `<outputDir>/sovrium-search/`, and is served by the existing public-dir route mount.

**Self-activating**: the feature turns on the moment a `type: 'search-input'` component with `scope: page` appears anywhere in the schema. No env var, no top-level `app.search` config, no flag. Schema declares intent, the build/start path activates it.

**Sovrium-native**: pure TypeScript indexer (no Rust binary, no `bunx pagefind`, no third-party WASM). Trade-off: full index loads into the client, so the target ceiling is ~500 public pages. A future `engine: 'pagefind'` opt-in can be added if a user hits the scale wall.

---

## US-PAGES-PUBLIC-SEARCH-001: Page search component renders input

**As a** developer,
**I want to** add a `type: 'search-input'` component with `scope: page` to a page,
**so that** an accessible search input renders server-side and a client island hydrates it with search behavior.

### Configuration

```yaml
pages:
  - id: home
    name: home
    path: /
    components:
      - type: search-input
        scope: page
        placeholder: Search the site...
        maxResults: 10
```

### Acceptance Criteria

| Spec ID                                | Criterion                                                                                                        | Status |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PUBLIC-SEARCH-COMPONENT-001        | `type: 'search-input'` with `scope: page` validates with `placeholder` and `maxResults`                          | ✅     |
| APP-PUBLIC-SEARCH-COMPONENT-002        | The component server-renders accessible `<input type="search">` markup, present in the HTML before any hydration | ✅     |
| APP-PUBLIC-SEARCH-COMPONENT-003        | Configured `placeholder` text appears on the input                                                               | ✅     |
| APP-PUBLIC-SEARCH-COMPONENT-REGRESSION | Regression: page-scoped `search-input` schema + SSR + placeholder workflow                                       | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/content/search-input.ts`
- **Renderer dispatch**: `src/presentation/render/elements/interactive-renderers.tsx` → `renderPageSearch`
- **Client island**: `src/presentation/islands/search/page-search-island.tsx`

---

## US-PAGES-PUBLIC-SEARCH-002: Build emits search index

**As a** developer,
**I want to** have `sovrium build` emit `<outputDir>/sovrium-search/index.json` and `runtime.js` whenever the schema contains a page-scoped `search-input` component,
**so that** my deployed static site has a working, no-runtime-server search experience.

### Acceptance Criteria

| Spec ID                            | Criterion                                                                    | Status |
| ---------------------------------- | ---------------------------------------------------------------------------- | ------ |
| APP-PUBLIC-SEARCH-BUILD-001        | `sovrium build` writes `<outputDir>/sovrium-search/index.json` (valid JSON)  | ✅     |
| APP-PUBLIC-SEARCH-BUILD-002        | `sovrium build` writes `<outputDir>/sovrium-search/runtime.js`               | ✅     |
| APP-PUBLIC-SEARCH-BUILD-003        | Emitted `index.json` has a `pages` array containing each indexed public page | ✅     |
| APP-PUBLIC-SEARCH-BUILD-REGRESSION | Regression: full build emission flow validation                              | ✅     |

### Implementation References

- **Use-case**: `src/application/use-cases/server/generate-search-index.ts`
- **CLI integration**: `src/index.ts::build` — conditional on `hasPageSearchComponent(app)`

---

## US-PAGES-PUBLIC-SEARCH-003: Zero emission without component

**As a** developer using Sovrium for a site that doesn't want search,
**I want to** have `sovrium build` produce no `sovrium-search/` directory when no page-scoped `search-input` component exists in the schema,
**so that** I don't pay the index-file cost for a feature I'm not using.

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                      | Status |
| --------------------------------- | ---------------------------------------------------------------------------------------------- | ------ |
| APP-PUBLIC-SEARCH-NOOP-001        | `sovrium build` produces NO `sovrium-search/` directory when activation gate is false          | ✅     |
| APP-PUBLIC-SEARCH-NOOP-002        | Build produces NO `sovrium-search/` directory for a `search-input` that publishes on a channel | ✅     |
| APP-PUBLIC-SEARCH-NOOP-REGRESSION | Regression: activation gate suppresses all index emission                                      | ✅     |

`-002` pins that the gate reads the SCOPE and not the type name. A `search-input` that publishes its
query on a channel is a bound-filter input: it reads no index, so it builds none. The criterion has
a `scope: page` control beside it, so it cannot pass on a build that emits no index under any
config.

### Implementation References

- **Activation predicate**: `src/domain/models/app/pages/has-page-search.ts` — pure function, no Effect deps. It keys on `scope: 'page'`, NOT on the type: a `search-input` that publishes its query on a channel reads no index, so matching the type alone would make every bound-filter input in a config build an index at boot

---

## US-PAGES-PUBLIC-SEARCH-004: Start serves search index

**As a** developer running `sovrium start` in development or production,
**I want to** have `/sovrium-search/index.json` and `/sovrium-search/runtime.js` served from request #1,
**so that** the search component works from the first page load.

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                             | Status |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PUBLIC-SEARCH-START-001          | `GET /sovrium-search/index.json` returns 200 with `Content-Type: application/json`                                                                    | ✅     |
| APP-PUBLIC-SEARCH-START-002          | Response JSON has a `pages` array, each entry with `url`, `title`, and `excerptText`                                                                  | ✅     |
| APP-PUBLIC-SEARCH-START-003          | `GET /sovrium-search/runtime.js` returns 200 with a JS content type                                                                                   | ✅     |
| APP-PUBLIC-SEARCH-START-REGRESSION   | Regression: full pre-boot serve flow                                                                                                                  | ✅     |
| APP-PUBLIC-SEARCH-START-004          | Starting an app leaves its own folder untouched: the search index is served while nothing is written under the app's `public/` directory              | ✅     |
| APP-PUBLIC-SEARCH-START-005          | The search index a server builds at start is written under its data directory, beside the database, and served from there                             | ✅     |
| APP-PUBLIC-SEARCH-START-REGRESSION-2 | Regression: an author starts an app twice and its folder holds only what they wrote, while search works                                               | [ ]    |
| APP-PUBLIC-SEARCH-START-006          | A page search box declared for one screen size (under a breakpoint's `responsive.<bp>.children`) makes the server build the search index and serve it | ✅     |
| APP-PUBLIC-SEARCH-START-REGRESSION-3 | Regression: a page search box declared for one screen size gets its search index                                                                      | ✅     |

### The index is not part of the app (`-004`, `-005`)

The index is a runtime artefact, so starting an app leaves nothing in the app's conventional `public/` folder: it is written under the data directory, beside the database, and served at the same two addresses (DEC-193). `sovrium build` keeps writing it into its own output directory, which is a build product. Pointer: `prepareSearchArtifacts` / `resolveEffectivePublicDir` in `src/application/use-cases/server/start-server.ts` hand `prebuildSearchIndex` (`prebuild-search-index.ts`) a directory under the data dir, and the static route serving `/sovrium-search/*` reads it from there.

### Implementation References

- **CLI integration**: `src/cli/commands/start.ts::handleStartCommand` — pre-boot indexer
- **Asset mount**: `setupPublicDirRoute` in `src/infrastructure/server/route-setup/static-assets.ts` auto-serves `/sovrium-search/*`

---

## US-PAGES-PUBLIC-SEARCH-005: Access filter excludes non-public pages

**As a** site author with mixed public + authenticated pages,
**I want to** have the indexed corpus contain only pages with `access` missing or `access: 'all'`,
**so that** authenticated content cannot leak through the client-side index.

### Acceptance Criteria

| Spec ID                             | Criterion                                                                  | Status |
| ----------------------------------- | -------------------------------------------------------------------------- | ------ |
| APP-PUBLIC-SEARCH-ACCESS-001        | Page with `access: 'authenticated'` is absent from the index `pages` array | ✅     |
| APP-PUBLIC-SEARCH-ACCESS-002        | Page with `access: ['admin']` is absent from the index                     | ✅     |
| APP-PUBLIC-SEARCH-ACCESS-003        | Page with extended `access.require` shape is absent from the index         | ✅     |
| APP-PUBLIC-SEARCH-ACCESS-004        | Page with `access: 'all'` IS present in the index                          | ✅     |
| APP-PUBLIC-SEARCH-ACCESS-005        | Page with `access` omitted IS present in the index (default = public)      | ✅     |
| APP-PUBLIC-SEARCH-ACCESS-REGRESSION | Regression: index respects all five access permutations                    | ✅     |

### Implementation References

- **Public predicate**: `src/domain/models/app/pages/is-public.ts` — `isPublicPage(page): boolean`
- **Indexer integration**: filter in `generate-search-index.ts` use-case

---

## US-PAGES-PUBLIC-SEARCH-006: Underscore-prefix pages excluded

**As a** developer using `/_admin` and similar internal paths,
**I want to** have the existing underscore-prefix exclusion respected by the search index,
**so that** internal/admin pages stay out of the public index just as they stay out of the static build.

### Acceptance Criteria

| Spec ID                                 | Criterion                                                            | Status |
| --------------------------------------- | -------------------------------------------------------------------- | ------ |
| APP-PUBLIC-SEARCH-UNDERSCORE-001        | Page with `path: '/_admin'` is absent from the index URL list        | ✅     |
| APP-PUBLIC-SEARCH-UNDERSCORE-002        | Internal-page tokens are absent from indexed content                 | ✅     |
| APP-PUBLIC-SEARCH-UNDERSCORE-REGRESSION | Regression: underscore-prefix convention applies to the search index | ✅     |

### Implementation References

- **Filter**: `src/application/use-cases/server/static-language-generators.ts`

---

## US-PAGES-PUBLIC-SEARCH-007: Chrome excluded from index

**As a** developer with a global site nav and footer,
**I want to** have the indexed corpus contain only `<main>` body content via a `data-sovrium-search-body` marker,
**so that** search results don't surface nav-link words on every page and excerpts focus on page-specific content.

### Acceptance Criteria

| Spec ID                             | Criterion                                                            | Status |
| ----------------------------------- | -------------------------------------------------------------------- | ------ |
| APP-PUBLIC-SEARCH-CHROME-001        | Unique body token IS indexed                                         | ✅     |
| APP-PUBLIC-SEARCH-CHROME-002        | Unique nav token is NOT in any indexed page's body text              | ✅     |
| APP-PUBLIC-SEARCH-CHROME-003        | Per-page excerpt contains only body content (not chrome)             | ✅     |
| APP-PUBLIC-SEARCH-CHROME-REGRESSION | Regression: `data-sovrium-search-body` confines indexing to `<main>` | ✅     |

### Implementation References

- **DOM marker**: `data-sovrium-search-body` on `<main>` in `src/presentation/render/page/page-main.tsx`
- **Indexer extraction**: `generate-search-index.ts` reads only the marker's subtree

---

## US-PAGES-PUBLIC-SEARCH-008: Static build writes public pages only

**As a** developer with `access: 'authenticated'` pages in my schema,
**I want to** have `sovrium build` not emit static HTML files under `dist/` for non-public pages,
**so that** auth-required content is never published to a static host.

### Acceptance Criteria

| Spec ID                                   | Criterion                                                             | Status |
| ----------------------------------------- | --------------------------------------------------------------------- | ------ |
| APP-PUBLIC-SEARCH-STATIC-BUILD-001        | `dist/<auth-page>/index.html` and `dist/<auth-page>.html` not emitted | ✅     |
| APP-PUBLIC-SEARCH-STATIC-BUILD-002        | Public pages still emit while role-restricted pages are skipped       | ✅     |
| APP-PUBLIC-SEARCH-STATIC-BUILD-REGRESSION | Static builder respects all access permutations                       | ✅     |

### Implementation References

- **Where**: `src/application/use-cases/server/static-language-generators.ts` — `!startsWith('/_') && isPublicPage(page)`
- **Predicate**: `src/domain/models/app/pages/is-public.ts`

---

## US-PAGES-PUBLIC-SEARCH-009: Interactive search results

**As a** site visitor,
**I want to** type a query into the search input and see relevant pages listed below,
**so that** I can quickly find content without browsing the navigation.

### Configuration

```yaml
pages:
  - id: home
    name: home
    path: /
    components:
      - type: search-input
        scope: page
        placeholder: Search the site...
        maxResults: 5
```

`placeholder` and `maxResults` are those of US-PAGES-PUBLIC-SEARCH-001. `maxResults` caps the number
of result items rendered by the client island.

### Acceptance Criteria

| Spec ID                                | Criterion                                                                                              | Status |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------ | ------ |
| APP-PUBLIC-SEARCH-RESULTS-001          | Typing a body token opens a `role="listbox"` panel with at least one matching `role="option"`          | ✅     |
| APP-PUBLIC-SEARCH-RESULTS-002          | Each result shows the matched page's `<h1>` title AND an excerpt containing the body text              | ✅     |
| APP-PUBLIC-SEARCH-RESULTS-003          | Clicking a result navigates to the matched page's URL                                                  | ✅     |
| APP-PUBLIC-SEARCH-RESULTS-004          | Pressing Escape (or clearing the input) hides the results panel                                        | ✅     |
| APP-PUBLIC-SEARCH-RESULTS-005          | `maxResults: 3` against 5+ matching pages renders exactly 3 result items                               | ✅     |
| APP-PUBLIC-SEARCH-RESULTS-006          | A query no page matches opens the panel on one muted line naming the query, and offers no result       | ⏳     |
| APP-PUBLIC-SEARCH-RESULTS-REGRESSION-2 | A visitor who searches for a word no page holds is told so, then finds the page once the word is right | [ ]    |
| APP-PUBLIC-SEARCH-RESULTS-REGRESSION   | Regression: full type → results-visible → Escape-hides → maxResults-caps → click-navigates flow        | ✅     |

### Implementation References

- **Island**: `src/presentation/islands/search/page-search-island.tsx` — React component that hydrates the SSR placeholder, fetches `/sovrium-search/index.json` once, runs the matcher on input changes, and renders a `role="listbox"` panel with `role="option"` rows.
- **Shared matcher**: `src/presentation/islands/search/page-search-matcher.ts` — the single source of truth for tokenization + scoring, consumed by both the runtime and the React island.
- **Renderer**: `src/presentation/render/elements/interactive-renderers.tsx::renderPageSearch` — `data-island="search-input"` with `data-island-props='{"placeholder":...,"maxResults":...}'` for the island registry to hydrate.
- **Island registry**: `src/presentation/islands/island-registry.ts` — register `'search-input'` with `React.lazy(() => import('./search/page-search-island'))`.

### When nothing matches (`-006`)

A visitor must be able to tell a search that found nothing from one that has not run. When no page matches, the panel opens on one line, written in the muted foreground, that names the query (`data-slot="search-input-empty"`), and offers no option; correcting the query to one a page holds replaces the line with the matches. The line is the empty state of shadcn/ui's combobox, drawn in the search input's own anatomy (its input group, results list and rows are `US-THEMING-ISLANDS-NAVIGATION`'s). The search has no keyboard shortcut, so no shortcut hint is drawn.

### Behavior contract

- The input element rendered SSR-side is the SAME element the island hydrates — no swap, no remount, no focus loss.
- Result panel uses `role="listbox"` on the container and `role="option"` on each item for screen-reader compatibility.
- Each `role="option"` is navigable on click. The spec asserts only the resulting `page.url()`.
- Escape or empty-input collapses the panel. The panel re-opens when the user types again.
- The fetch of `/sovrium-search/index.json` happens once per page load (no per-keystroke network). Subsequent matching is in-memory.
- If the index fetch fails (404 / network error), the island degrades to no-op silently — the SSR `<input>` is still keyboardable, just non-functional.

---

## US-PAGES-PUBLIC-SEARCH-010: Session-scoped search

**As a** developer building an intranet, a knowledge base or a documentation site whose sections are gated,
**I want to** point a page search box at the pages the current reader may open,
**so that** a signed-in reader finds the handbook and restricted articles they are allowed to read, while a visitor who is not signed in still finds only public pages.

### Background

The page search box searches a prebuilt index that is served as a static file to anyone. That file holds public pages only: a page gated by `access` never enters it. An intranet, a knowledge base or a docs site with a members-only area also needs a search over the part of the site its readers use.

A box can ask for that other corpus — answered by the server per request, filtered per caller.

The command palette answers page results from `GET /api/command-search` through the same per-caller filter; its criteria are in `pages/command-search/hardening.md`.

### Configuration

```yaml
name: northwind-intranet
auth:
  strategies:
    - type: emailAndPassword
pages:
  - name: home
    path: /
    components:
      - type: search-input
        scope: page
        index: session
        placeholder: Search the intranet...
  - name: handbook
    path: /handbook/:slug
    access: authenticated
    contentDir:
      directory: content/handbook
      slugFrom: filename
  - name: leadership
    path: /leadership/:slug
    access: [admin]
    contentDir:
      directory: content/leadership
      slugFrom: filename
```

`index` sits beside `scope` and is read under `scope: page` only. `public` — what an omitted key means — keeps the prebuilt static index. `session` makes the box ask the server on each query, at `GET /api/search/pages?q=<query>`, which answers with the pages the caller may open: public pages for a visitor who is not signed in, plus the gated pages and content-directory articles their role allows once they are.

### Acceptance Criteria

| Spec ID                                | Criterion                                                                                                                                                           | Status |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PUBLIC-SEARCH-SESSION-001          | A signed-in reader searching a session box finds the gated article and the gated page their role may open, in the results panel and in the search response          | ✅     |
| APP-PUBLIC-SEARCH-SESSION-002          | A visitor who is not signed in searching the same box gets only public pages: no gated title, excerpt or path in the results panel, the search response or the page | ✅     |
| APP-PUBLIC-SEARCH-SESSION-003          | A member finds the article members may read but nothing restricted to admins, while an admin searching the same words finds both                                    | ✅     |
| APP-PUBLIC-SEARCH-SESSION-004          | The static search index served to anyone still holds public pages only when a session box is configured beside it                                                   | ✅     |
| APP-PUBLIC-SEARCH-SESSION-005          | A page search box with no `index` on the same app keeps searching the public pages only, whoever is signed in                                                       | ✅     |
| APP-PUBLIC-SEARCH-SESSION-006          | `sovrium validate` refuses an `index` outside `public` and `session` and names the accepted values                                                                  | ✅     |
| APP-PUBLIC-SEARCH-SESSION-REGRESSION   | Regression: a visitor, a member and an admin each search the intranet and each finds exactly the pages they may open                                                | ✅     |
| APP-PUBLIC-SEARCH-SESSION-007          | A page whose title matches the query is ranked before pages that only mention it in their body                                                                      | ✅     |
| APP-PUBLIC-SEARCH-SESSION-008          | An article gated by the `access` of its frontmatter is found only by the roles it names: no title, path or excerpt reaches anyone else                              | ✅     |
| APP-PUBLIC-SEARCH-SESSION-REGRESSION-2 | Regression: a handbook reader finds the policy by its name and never the managers' folder                                                                           | [ ]    |

### Ranking and gated articles (`-007`, `-008`)

A title match ranks first: searching "expense" lists the article titled "Expense policy" before a guide that mentions expenses in its body. An article may also declare `access` in its frontmatter (`US-PAGES-LAYOUT-MARKDOWN-PAGES-002`, `-161`); the session search follows it like the router (DEC-205). Pointer: the ranking and the filter live in the page corpus `src/application/use-cases/search/page-search-corpus.ts` read by `src/presentation/api/search/page-search-routes.ts`.

### Implementation References

- **Option**: `src/domain/models/app/pages/components/component-types/content/search-input.ts` — `index: 'public' | 'session'`, optional, inert on a box that publishes.
- **Static index stays public-only**: `src/application/use-cases/server/generate-search-index.ts` and `prebuild-search-index.ts` read `getPublicPagePaths` and nothing else.
- **Per-caller filter**: `checkPageAccess` in `src/domain/models/app/pages/page-access-check.ts`, the router's own check — never `isPublicPage`, which answers the anonymous question only and would hide every gated page from a reader allowed to open it.
- **Shared page corpus**: the page half of `src/application/use-cases/search/command-search.ts` (`searchPages`, `searchContentDirPages`) walks declared pages and content-directory articles with excerpts; the route and the palette read one corpus through one filter.
- **Route**: `GET /api/search/pages?q=` beside `src/presentation/api/search/routes.ts`, reachable without a session (it then answers public pages), with the same two-character floor, rate limit and `Cache-Control: private` as the palette — the answer depends on the caller, so no shared cache may store it.
- **Island**: `src/presentation/islands/search/page-search-island.tsx` — under `index: session` it queries the route per keystroke (debounced) instead of fetching `/sovrium-search/index.json` once.

---

## Cross-feature dependencies

- **Pages access** (`PageAccessSchema`) — the indexer and the static builder both read `page.access` via the shared `isPublicPage` predicate.
- **Static site generator** (`generateStatic` / `static-language-generators.ts`) — the public-page filter and the `searchIndexMode` flag both live here.
- **Public-dir mount** (`setupPublicDirRoute`) — auto-serves `/sovrium-search/*` without any new route registration.

## Not included

- Multi-language indexes (one per `defaultLanguage`).
- Stemming, synonyms, fuzzy matching.
- `engine: 'pagefind' | 'sovrium-native'` opt-in for sites with >500 public pages.
- `data-sovrium-search-weight` for per-section relevance boosts.
- Faceted filters UI in the client island.
