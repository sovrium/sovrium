# Gotchas: data, engines and doubles

Traps met while a spec seeds, boots or reads data, each as symptom → fix. Binds nothing; the general
traps are in [`gotchas.md`](gotchas.md), the browser ones in [`gotchas-page.md`](gotchas-page.md).

**Contents:** Seeding and reading rows · Engines and harness defaults · Automations and AI · Mail and doubles

## Seeding and reading rows

- **Seeded explicit ids do not advance the Postgres sequence**: the next API create answers a
  misleading 409. Seed rows at id 100+.
- **An existence oracle**: send the missing request first and pin its status, then assert the
  hidden answer equals it (status and body). Never hard-code one error shape per surface.
- **A form-stored attachment** is `{ url, name, size, mimeType }`, no `key`: seed through the form
  when the defect is about form-filed files.
- **A sign-up loop answers 429.** Sign-up takes 20 requests per client and window, the admin endpoints
  10 a second. Fill a directory with `seedDirectoryAccounts` (`specs/fixtures/auth-accounts.ts`). Its
  accounts have no credential: use `signUp` for one that must sign in.
- **Day buckets merge at some hours.** Seed them from one captured instant, and anchor earlier days at
  UTC noon.
- **A wrong time zone looks right when the browser and the server share it.** To prove how a time is
  shown, give the browser a `timezoneId` different from the server's.
- **An exact float passes on a Mac and fails in CI.** The last digit of a PostgreSQL percentile can
  differ between ARM and x86. Use `toBeCloseTo(value, 6)`, or `expect.closeTo` inside `toEqual`.

## Engines and harness defaults

- **The Postgres lane fails loudly**, it never skips. A `test.skip` guard would add the vacuity
  it claims to prevent. `N passed` is not proof the pg lane ran: look for `[postgres]` titles.
- **`useDatabase: false` boots SQLite** and binds an in-process worker's engine.
- **`no such table` right after a boot that declared it.** Once a test has booted SQLite, a default
  boot leaves `executeQuery` on that file. Pass `databaseEngine: 'postgres'` (or `freshDatabase`) on
  the second boot.
- **To force a database failure on both engines, `DROP TABLE` the backing table mid-test**: the route
  still finds the table in the config, and fails at the database. Dropping an indexed column is
  refused by SQLite. For a plain 500 with no table, use the development-only `/test/error`.
- **Files are not on disk.** The harness stores them in an S3 container: pass
  `STORAGE_PROVIDER: 'local'` and a `STORAGE_LOCAL_DIRECTORY` to look at the disk.
- **A private or loopback address is not refused.** The harness allows them: pass
  `SOVRIUM_ALLOW_PRIVATE_OUTBOUND: ''`, on a spawned server, to test the refusal.
- **A page-weight figure measures the suite's shared stylesheet.** Pass `SOVRIUM_CSS_FILE: ''` and
  `SOVRIUM_TAILWIND_CACHE: 'off'` to weigh the app's own.
- **Env-gated features**: `startServerWithSchema(schema, { env })` forwards env; every parent
  `SOVRIUM_*`/`BUN_*` var leaks into children, so an "absent when unset" spec passes
  `SOVRIUM_X: ''` explicitly.

## Automations and AI

- **Step results**: `{{steps.<name>.<key>}}`, with no `.output.` level. A step name matches
  `[a-zA-Z][a-zA-Z0-9_]*`, and `record/update` takes `data` plus `filter`, not `id` plus `fields`.
- **A run row never says `success`**, the engine's internal word. Assert `completed`,
  `completed-with-errors` or `failed`. A step that was passed over still leaves a `skipped` row, so
  count steps by status. Read them with `findRunSteps` (`specs/fixtures/automations.ts`).
- **A run seeded in SQL inserts nothing.** The engine writes an automation's
  `automation_definitions` row at its first run, not at boot, so a seed that selects its id finds
  none. Insert the definition first.
- **An AI reply claims an action that never happened**: the double says what you seeded. Assert the
  effect (the row, the run).
- **A retrieval spec returns an arbitrary set.** The double derives an unseeded embedding from the
  text's characters. Seed a vector for each stored text and for the query, before inserting the rows.
- **An unreachable AI provider** for a spec: keep the mock env and set
  `AI_BASE_URL: 'http://127.0.0.1:9/v1'` (port 9 refuses at once).

## Mail and doubles

- **Mailpit's list rows carry no body**: a `waitForEmail` predicate keys on `Subject`. Default
  subjects embed the app name, so a keyword regex can match the name; "nothing was mailed" needs
  a positive mail first.
- **`mockServer` and the AI double accumulate across reboot steps**: `freshDatabase` does not
  clear them. `await mockServer.clear()` / `ai.reset()` at the start of the story.
- **`MOCK_SERVER_PORT=0` breaks connection specs**: use a fixed port.
