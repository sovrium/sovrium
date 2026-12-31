# Gotchas: spec harness, boots, folding, ports, caching

Traps in the E2E harness and in the spec files themselves. Each entry gives the symptom, the
cause and what to do. Search for the words in your failure (an error string, a component, a
fixture name), then check the file an entry names before acting: the code moves on.

**Contents:** Locators and assertions · Waits, clocks and timing · Boots, ports and environment ·
Fixtures, seeds and permissions · Stubs, requests and mail · Caching and per-visitor values ·
Dialects and raw rows · Gates a spec change trips

## Locators and assertions

- **`getByRole('menu')` matches two menus.** A Base UI menu stays mounted while it closes. Name the menu by its trigger. A row action sharing a bulk action's label is matched twice the same way: scope to `[data-slot="data-table-bulk-actions"]`.
- **A row click opens nothing, or sends a `mailto:` request.** The row's centre lands on a link cell. Click a plain text cell, such as the name.
- **`getByRole('cell', { name })` matches two cells.** A row's action button is named after the row, so its cell is too. Add `exact: true`, and run every spec of the grids that draw that button.
- **`getByRole('table', { name })` finds nothing on a data grid.** With an `aria-label`, or when cells can be navigated, the table's role is `grid`. Use `getByRole('grid', { name })`.
- **`getByLabel(…, { exact: true })` misses a control whose accessible name is right.** It compares the label's whole text, a hidden unit included. Put the unit outside the `<label>`, or use `getByRole` with the name.
- **`not.toContainText` or `getByText(…).toHaveCount(0)` fails on text nobody sees.** Both read hidden nodes, `sr-only` ones included. Assert that the text is not visible, or remove the node. Before adding a hidden sentence to a page, search the specs for the negative check.
- **`not.toBeFocused()` fails on an element that is gone.** It needs the element. Use `toHaveCount(0)`.
- **Two pieces of text read stuck together (`NameVerb`), or never equal `innerText()`.** `textContent`, which `toHaveText` and `toContainText` read, puts nothing between blocks, and a flex gap is not a space. Put a space in the content, or pass `{ useInnerText: true }`.
- **`outer.filter({ has: … })` matches nothing although the element is there.** The inner locator is resolved inside each outer element. Start it from what the outer element contains, never from a dialog or `main` around it.
- **A click on an `aria-disabled` control times out.** Playwright waits for it to be enabled. Use `dispatchEvent('click')` to prove that nothing happens.
- **`.check()` times out on a radio that advances the screen.** It waits for the checked state of a control that is gone. Use `.click()`.
- **`getByRole('row')` finds nothing while a dialog is open.** A modal Base UI dialog hides the rest of the page from roles. Read rows with `tbody tr[data-row-id]`.
- **Replacing a native select turns distant specs red.** Search every spec for `selectOption`, `select[name=` and `locator('option')` before the change.
- **`<noscript>` text is never found with JavaScript disabled.** Chromium keeps it as raw text. Draw a plain element and hide it by script.

## Waits, clocks and timing

- **A click right after load opens nothing.** The island's placeholder button carries `data-awaits-script`, so the runtime enables it before the island mounts. Draw the placeholder plain `disabled`.
- **`waitForURL` passes too early** when a control leaves and comes back to the same path. Wait for the callback with `waitForResponse`.
- **Text typed just after load reverts, mostly on CI.** `innerHTML` copies attributes, not typed values. An island that keeps its server markup goes through `inlineLiveFormState`. Reproduce by delaying `**/assets/islands/chunks/*.js` with `page.route`.
- **A button ignores the click that leaves a field.** Removing an error on `focusout` moves the button between mouse down and mouse up. Clear errors on `input`, not on `focusout`.
- **The test is signed out just after turning two-factor off.** That creates a new session and deletes the old one, and a poll sent with the old cookie clears the new. Wait for the form's confirmation before polling.
- **`expect.poll` fails at the first try.** It does not retry a callback that throws. Poll a value that is always readable, such as a count, not `getLatestRunByName`, which throws while there is no run; or use `expect(async () => …).toPass()`.
- **A spec reads the wrong run as the newest.** Two runs started together have no reliable `created_at` order. Compare sorted statuses, never the first row, and count `queued` as unfinished.
- **"Blocked script execution in 'about:srcdoc'"** in a spec is not the product: Playwright's clock injects a script into every frame.

## Boots, ports and environment

- **An environment variable you exported does not reach a spawned server.** `specs/fixtures/server.ts` forwards the names in `PARENT_ENV_ALLOWLIST` and every variable starting with `SOVRIUM_` or `BUN_`, nothing else. Pass any other one through the boot's `env` option.
- **`serverOutput()` says nothing after a refused boot.** The refused boot's output is in the rejection's message: read it there.
- **`Port N on localhost is in use` refuses a CLI spec's boot.** A `PORT` set on purpose never falls back, and the check covers `127.0.0.1` and `::1`, while a listener on `::` can open on macOS beside one on `127.0.0.1`. Reserve the port on both loopback addresses, or pass port 0.
- **Counts are wrong only in parallel runs.** Servers started with `startCliWithConfigFile` share the default port. Pass `port: 0`. A server under test is killed 500 ms after SIGTERM, so any wait on shutdown must be shorter.
- **An absolute URL built by the server says `localhost:0`.** The test server boots on port 0. Keep the URL's path and query, on the page's origin. Two lines printed by a CLI can also arrive apart: print them in one write.
- **A reader of `sovrium reload` reports the previous verdict.** A restart publishes two status records, the boot, then the verdict. Wait until `lastReload.at` changes, never for the next `seq`.
- **Renaming a table between two boots answers `Refusing to drop table`.** A rename is recognised only from an `id` written in the config. Write the table's `id`, or call `emptyAppTables` before the second boot.
- **`Timed out waiting for bootstrap server` on a second call.** The shared database already has its first admin, so no token is printed. Boot with `{ freshDatabase: true }` first. That option does not clear files in local storage.
- **A regression that signs in at every step starts being refused.** Sign-ins are limited per window. Boot with `{ rateLimitWindowSeconds: 1 }`, or sign each caller in once and reuse the session.
- **A language chosen in one step leaks into a later boot.** Cookies ignore the port and outlive a server swap. Clear cookies at each boot.
- **Every run fails in setup because the AI mock exited `before announcing its port`.** An orphan mock of an earlier run holds the `AI_TEST_PORT` of your `.env.local`. Find it with `lsof -nP -iTCP:<port> -sTCP:LISTEN`, check that its path is your worktree, and stop that PID.
- **Red only on Linux.** Run the spec in Playwright's Linux image, at the version `package.json` pins, with `CI=true`, `E2E_SHARED_CONTAINERS=true`, and `TEST_DATABASE_CONTAINER_URL` and `MINIO_PORT` naming a PostgreSQL (with pgvector) and a MinIO it can reach. `specs/ci/setup-shared-containers.ts` shows what both must hold, the template database included.

## Fixtures, seeds and permissions

- **An older fixture's write by a member or a viewer is refused.** A field without a `write` rule is writable only by a role that can read it; a `write` rule naming the role is enough on its own (`field-write-permission-service.ts`). Give the fixture a field rule or an explicit grant; keep the assertion.
- **A signed-out visitor sees no rows, or a 404.** A table without permissions is closed to them. Give the fixture `permissions: { read: 'all' }`, also when a folded step brings `auth` in; keep the assertion.
- **A palette search finds nothing in one table.** The result cap covers all tables together, in declaration order (`command-search.ts`). When a spec seeds many matching rows, query a word only the expected table holds.
- **A member sees none of the activity entries a spec seeded.** Each entry is gated like its record, and one whose `table_name` the app does not declare is shown to admins only. Declare the table in the fixture.
- **A page falls in the wrong design zone.** The pattern `/` is a prefix of every path, so it beats the catch-all. Fix the fixture's patterns; never special-case `/`.
- **A spec's "no config" case silently gets a config.** A helper called with `undefined` uses its default. Let it take `null`. A test fake missing a port method throws a defect that `Effect.catch` does not catch: add the method to every fake.
- **"The row is still there" passes although it was deleted.** Deletes are soft. Add `deleted_at IS NULL` to every survivor check.
- **An API create answers 409 after rows were seeded with explicit ids.** On PostgreSQL the sequence still starts at 1. Seed ids far from it (101 and up), or a unique-value check passes for the wrong reason: the log then names the `_pkey` constraint.
- **Ageing rows with `UPDATE … SET created_at` works on SQLite and does nothing on PostgreSQL**, where a trigger restores the old value. Set `created_at` in the INSERT.
- **A spec that alters the last character of a base64url value finds it still valid.** That character carries unused bits. Alter one in the middle.

## Stubs, requests and mail

- **A stub on `page.context().route()` is ignored and the page shows `chrome-error://`.** The `page` fixture aborts every external request, and page routes run first. Stub on `page.route`, and on the context too for new tabs.
- **`page.route(/host\.example/)` aborts the test's own page** when its query holds that host. Match `url.hostname` in a function.
- **`page.request.get()` returns an empty body.** The harness sets `maxRedirects: 0`, so a redirect is not followed. Pass `{ maxRedirects: 20 }`, or assert the status and `location`.
- **A records `filter` answers 400.** The API refuses an operator outside `FILTER_OPERATOR_VOCABULARY`, such as the short `eq`. Islands translate theirs; a raw request in a spec must write `equals`.
- **`waitForEmail` never matches on `Text`.** Mailpit's list holds no body. Match on recipient or subject, then read `Text` on the returned message.
- **`getUserMedia` fails as if the visitor had refused.** Pages are sent `microphone=()` unless their configuration draws a recorder (`page-microphone-detection.ts`). Add a new capture surface there, never by scanning the HTML.
- **An `addInitScript` override leaks into later steps, or seeds storage again at each navigation.** It runs on every load until it is disposed. Dispose the object it returns, seed only when the key is absent, or use a page of its own from `page.context().newPage()`, with absolute addresses: only the fixture's `page` knows the server.
- **An AI mock seed answers the wrong turn.** A seed matches any message of the request, the system prompt included, and the first match wins. Seed with words only that question holds, or make the seed `once`.
- **The browser shows `ERR_EMPTY_RESPONSE` from a one-shot `Bun.serve` listener.** `server.stop(true)` cut the answer in flight. Call `server.stop()` first, and force it only after the answer is sent.
- **A webhook answers 500 in a spec expecting 200.** Its run failed. Read the run's steps before suspecting the route.
- **A synchronous webhook answers 202 with a run id instead of its result.** The run outlived the answer budget (`run-answer-budget.ts`, about 8 s by default). Poll the run, or shorten it. Actions also time out after 10 s locally and 30 s on CI: confirm a local-only red with `CI=1 CI_RETRIES=0`.
- **A step value prints as `***` in the run.** It equals the value of a secret environment variable, and run output is redacted (`redact-secrets.ts`). Use another value in the fixture.
- **An approval request fails after about 10 s although the run resumed.** The answer waits for the resumed steps, and the listener ends a request idle past `SOVRIUM_REQUEST_IDLE_TIMEOUT_S`. Keep the delay after an approval shorter. A second press then gets 409 `ApprovalAlreadyResolved`.

## Caching and per-visitor values

- **Every visitor gets the same random value from a form page.** A page holding a `formRef` is cached and shared. Draw the value empty and let the form's script create it with `getRandomValues`: `randomUUID` needs HTTPS.
- **A page shows an earlier visit's state and sends no request.** Browsers cache anonymous pages (`page-cacheability.ts`: 300 s, or 60 s when shared caches are bypassed). Mark a page that varies with a cookie `perVisit: true`, and one that varies with the reader dynamic.
- **A built site prints `http://localhost` addresses, sitemap included.** The build crawls pages at that origin. Set `SOVRIUM_BASE_URL` for the build; code must read `BASE_URL`, not the request.
- **A design-system export differs from one run to the next.** A component reads the real clock. On the render path use `renderNow()`. A new data island draws its server skeleton through `islandFallback`.
- **The session does not say whether a cookie or an API key signed the caller in.** Ask the request with `presentsApiKeyOnly(c)` (`request-credential.ts`).

## Dialects and raw rows

- **A timestamp read back from PostgreSQL always ends in `.000Z`.** The driver returns a `Date`, and `String(date)` drops milliseconds. Convert with `new Date(value)`.
- **An old CHECK cannot be simulated with `ALTER TABLE` on SQLite.** SQLite keeps a CHECK in the table's `CREATE TABLE` text, and `writable_schema` is refused. Drop and create the table again. Compare CHECKs by clause, not by name.
- **A SQLite unit test passes although the column is missing.** SQLite reads an unknown double-quoted name as text. Test that rewrite without a database. Raw SQLite rows also hold booleans as 0 and 1: format them before comparing.
- **A unit test with a fake database runner fails only after another one.** `listTableColumns` caches per process. Call `resetTableColumnCache` in `beforeEach`.

## Gates a spec change trips

- **`bun run progress --update-stories` rewrites many unrelated story files.** Run plain `bun run progress`, and tick your own rows by hand.
- **Narrowing a read endpoint turns unrelated specs red.** They read stored rows through it. Search `specs/` for the endpoint first, and have those specs read with `executeQuery`.
- **After adding an admin read, `every-admin-read-has-a-tool.spec.ts` fails.** Its `PARITY_TOOLS` list is exact. Add the new tool name there in the same commit.
- **A new `role="status"` breaks strict `getByRole('status')` checks.** Use `aria-live="polite"` for a second live region.
