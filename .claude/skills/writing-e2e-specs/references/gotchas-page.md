# Gotchas: reading the page

Traps met while a spec reads or drives a page, each as symptom → fix. Binds nothing; the general
traps are in [`gotchas.md`](gotchas.md), the seeding ones in [`gotchas-data.md`](gotchas-data.md).

**Contents:** Locators · Waits and requests · What the reader sees · Hydration, pending states and forms

## Locators

- **A driving error is not RED.** A popover trigger is named by its first child's `props.label`
  (else "Open"); a `getByRole` that times out on a wrong name is a spec bug.
- **A string `name` in `getByRole` is a case-insensitive substring**, so a new "Save as copy" button
  breaks an older `{ name: 'Save' }`. Search `specs/` for overlapping names before adding a control;
  pass `exact: true` or scope by region.
- **A drawer, dialog or menu is not inside its `[data-island]` host**: it is portalled out of it. Never
  scope to the host; address the popup by role and name.
- **A bare `tbody tr` also matches the loading skeleton, group headers and the add-row line.** Address
  data rows as `tbody tr[data-row-id]`. Once a cell enters edit mode, hold its row by that id, not
  `hasText`: an input's value is not text.

## Waits and requests

- **`locator.count()`, `all()` and `evaluateAll()` do not wait**: after a keystroke or a navigation
  they read the old page, or nothing. Put a web-first assertion (`toHaveCount`, first row visible)
  before any such read or loop.
- **`waitForRequest` on a widget's endpoint can wait for ever.** Its first answer often travels in the
  page itself, or in a batched `POST /api/reads`. Use `waitForAnswer`, `recordAnswers` and `holdReads`
  (`specs/helpers/first-answers.ts`), which watch every door.
- **A request a spec does wait for**: create the wait before `goto` or the click, and pair every "at
  most N requests" with proof of at least one. A sent request is not an answered one: await
  `waitForResponse` and check its status before reading back a write.
- **A `page.route` glob that ends at the path misses the same path with a query string.** End it with
  `*`, or pass a RegExp.

## What the reader sees

- **`toBeVisible()` passes on visually hidden text**: an `sr-only` element still has a 1x1 box. To
  prove a reader sees a heading or a label, assert the visible element or its bounding box; keep role
  and name assertions for the accessible copy.
- **`toBeVisible()` passes under a covering top layer.** To prove something opens above or
  below a dialog, use `document.elementFromPoint` at its centre.
- **A computed style read right after a focus, a hover or a theme change is an in-between value**:
  buttons animate. Read it inside `expect(async () => …).toPass({ timeout })` and refuse a transparent
  value.
- **An `rgb()` pattern matches nothing**: colour tokens read back as `oklch(...)`. For contrast use
  `contrastReadingsWithin` (`specs/admin/_legibility-probes.ts`), which paints the colour and reads
  the pixel.
- **`shadow-none` is not `box-shadow: none`** in Tailwind v4: assert every layer is transparent.
- **`not.toContain('$t:')` does not prove a translation**: an undeclared key prints as the bare key, and
  a hardcoded English literal passes too. Assert the translated words in the visible text, never in
  the raw HTML, whose `data-translations` attributes carry every language.

## Hydration, pending states and forms

- **To hold hydration, hold the scripts under `/assets/islands/`**, or the entry alone
  (`/assets/islands/island-client-*` from source, `island-entry-*` in the binary). Never a chunk by
  name: the bundler chooses it, and shared chunks are called `chunks/island-client-*` too. Navigate
  with `waitUntil: 'commit'`: a held module script also holds `DOMContentLoaded` and `load`.
- **A pending state is gone before the assertion reads it.** Never time it: `holdRequests`
  (`specs/fixtures/in-flight.ts`) keeps the request open until released, and `pressAgain` presses a
  busy control, which a locator click would wait out.
- **"No toast" with `toHaveCount(0)` passes once a wrongly shown toast has gone.** Log them from the
  start with `recordToasts` (same file).
- **An edit form saves by two roads.** Once its script has run it sends a PATCH and the page stays;
  before that, or without JavaScript, it is a native POST to
  `/api/tables/<table>/records/<id>/update`. Wait for `[data-island-ready="true"]` to test the first;
  post the form yourself, or turn JavaScript off, to test the second.
- **A spec about a remembered choice tests only the default**, because every context starts with empty
  storage. Seed the other value with `page.addInitScript`.
- **A planted cookie the server never receives.** Test servers answer on `127.0.0.1`, so a cookie for
  `http://localhost:3000` stays in the jar, and `url: page.url()` limits it to the current folder. Use
  `url: new URL('/', page.url()).href`, and assert what the cookie changes, not only a status.
