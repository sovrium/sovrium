# Gotchas

Traps already paid for while writing specs, each as symptom → fix. These files bind nothing;
they save a failed run. Read this one once per session before the first RED-proof run, and a
sibling when the spec touches its topic:

- [`gotchas-page.md`](gotchas-page.md): locators, waits, requests, visibility, computed styles,
  translations, hydration, pending states.
- [`gotchas-data.md`](gotchas-data.md): seeding, engines, storage, automations, AI, mail, time.

Each entry records what was true when it was met: re-check it against the current tree before
acting on it.

**Contents:** The file stops loading · The server refuses the config · The validator does not see what you wrote · Who is signed in · The spec is RED for the wrong reason, or GREEN for the wrong reason · Ids and story files

## The file stops loading

- **`async (fixtures) => helper(fixtures)` reds the whole file at collection**, before any
  `.fixme` is consulted. Playwright injects fixtures only through a destructuring pattern.
  Destructure at the wrapper (`async ({ page, startServerWithSchema }) =>`) and pass an object on.
  Type the helper as `{ readonly page: Page } & Pick<ServerFixtures, '…'>`. After changing a
  file's shape, run it once: a run that prints no `✓` or `✘` at all is a collection error.
- **A duplicate destructured key** (`{ startServerWithSchema: raw, startServerWithSchema }`)
  typechecks but Bun refuses it: "No tests found". Check that the file loads, not only `tsc`.
- **`} as const` must close the whole app-config object.** `as const` on inner literals leaves
  tuples like `auth.strategies` mistyped ("no match for required element at position 0").
- **`playwright/prefer-web-first-assertions`** rejects `expect(await loc.getAttribute('x'))`.
  Use `await expect(loc).toHaveAttribute('x', v)`.
- **`functional/immutable-data` is not enabled under `specs/`**: a disable comment for it is
  itself a lint error.

## The server refuses the config

"Server exited before starting" on a new spec is usually its config: read the refusal printed under
that line. The typecheck sees at most a misspelt key, and nothing at all once the config is cast.

- **`auth.roles` names a built-in role.** `admin`, `member` and `viewer` exist already. List one only
  to give it a `label` or a `defaultLanding` (which needs `auth.landingPath`); bare, or with a
  `level`, it is refused.
- **`agents` and approval actions need an `auth` block.**
- **Each `languages.supported[]` entry needs `label`**, not `name`.
- **A value the schema refuses at run time**: option colours are hex (`'#16A34A'`), an app `name` is a
  lowercase slug, an automation step name holds no hyphen.
- **What only a running server catches**: Postgres booleans in SQL are `true/false`, a many-to-many has no column,
  reading through a view is an allow-list.

## The validator does not see what you wrote

- **A factored assertion helper must be named `expect*`.** The no-assertion detector is textual
  (`/\bexpect[A-Za-z0-9]*\s*\(/`); a caller of `assertX()` reads as False Green, and only once the
  spec leaves `.fixme`, i.e. in someone else's GREEN run. `await expect.poll(...)` is invisible
  too: add a literal `expect(value)` after the poll.
- **A `test.step(` title `bun fmt` wraps onto the next line covers nothing.** The checker matches
  per line. Keep titles short enough to hug (about 127 columns); verify with
  `rg "test\.step\('<ID>"`.
- **`// WHEN / THEN:` is not a THEN comment.** Two lines.
- **`test(` followed by a string, wherever it stands,** is parsed as an untagged test ("Test missing
  tag"): in a comment, at the end of a helper's name (`approveLatest('close')`), in
  `/x/.test('abc')`. Reword the comment, rename the helper, use `toMatch`.
- **`//` in a `test.fixme` title** (a full URL) is read as a comment, and a complete body can be
  reported as having no implementation code. Leave the scheme out of the title.
- **A `|` inside an acceptance-criterion cell** splits the markdown row and the spec id reports
  as orphaned. Use commas in cells.
- **A split regression above the main one**: the first `@regression` in file order is the
  file's regression, so a `// REGRESSION-SPLIT:` sibling written above makes the real one
  "unmarked". Append splits at the end.
- **`red-rollup` only works over `test.fixme` ids.** Over real failing tests it reports
  fold-now, a warning that fails `--strict`.
- **A "this is RED" comment is a claim with a date.** Specs described as unimplemented were often
  already GREEN. Run the test, do not trust the prose.

## Who is signed in

- **`signUp` and `signIn` sign the whole browser context in**, as the last account named, and the
  `request` fixture is `page.request`: it carries that session. Sign the operator back in before the
  next admin call. For an anonymous call use a fresh `playwright.request.newContext()`, or a 404 or
  an "open to anyone" step passes for the wrong reason.
- **A `cookie` header on `page.request` replaces the session cookie**, so the call goes out anonymous.
  Other headers (`origin`, `x-forwarded-for`, `x-api-key`, `user-agent`), set on the call or through
  `setExtraHTTPHeaders`, keep the session.
- **A field-level refusal proves nothing for a role the table already refuses**: both answer 404, so
  the spec passes with the field rule deleted. Grant that role the table operation first, read a
  shared fixture's `permissions` before reusing it, and pair the refused caller with a permitted one.
- **An anti-enumeration sweep proves nothing about a path its admin control does not also request.** A
  route broken for everyone answers the same 404. Add each new admin route to both lists.
- **A poll on a protected endpoint must throw on 401 or 403**, or a missing sign-in reads as "the
  feature never ran". Pass `toPass({ timeout })`: it has no timeout of its own and runs to the test's.
- **A new authentication gate answers before the older checks.** Sign in the specs that expect a 400
  or a 503 from that route.

## The spec is RED for the wrong reason, or GREEN for the wrong reason

- **A RED that fails on its first assertion proves nothing about the later ones.** Patch a scratch fix
  into `src/`, or emulate the missing half with `route.continue({ postData })`, run the un-fixme'd
  copy to GREEN, then revert with an Edit and check `git status`.
- **`if (await locator.count())` or `try/catch` around an assertion, or accepting every value of an
  enum, cannot fail**, and no lint rule reports it.
- **A bare `rejects.toThrow()` passes on any boot failure.** A boot-refusal spec asserts the refusal's
  own sentence, from a config that is otherwise valid.
- **A query parameter the server ignores looks like a working filter** when the spec filters the
  response again in JavaScript. Assert on the set the API returned, with at least one row it must
  exclude. A key declared in an API schema proves nothing until a handler reads it.
- **Hand-seeded rows can hold a value the real writer never writes.** A spec for a sweep, a purge or a
  filter creates at least one row through the production road and counts it before the sweep.
- **A string `data` is JSON-serialised.** A malformed-body spec must send
  `Buffer.from('{"records": [')`, or the server receives valid JSON and answers 400 from the wrong
  branch. Assert the message, not only the status.
- **An absence assertion needs a positive control.** `not.toContain(secret)` passes when the
  secret never travelled; a "no hit" search passes when the endpoint 404s. Prove the stimulus
  entered (and the channel can return a hit), then assert the absence. For an oracle, two
  controls: matchability (the same query finds a planted token elsewhere) and reachability.
- **A negative guarded by two gates proves neither.** Hold every variable constant except the
  gate under test (a guest comment trips the "no author" gate before the status gate you meant).
- **Prove vacuity by breaking the guard**, not by reading: neuter it in `src/` with an Edit, run
  old and new assertions together, revert with an Edit, `git status` clean.
- **Asserting a URL was reached** passes on a 404. Hold the `Request` and assert
  `(await request.response())?.status()`. Asserting a DOM attribute nobody reads proves nothing:
  grep its read sites first.
- **The convenient config can be the one that works.** Before speccing a defect, vary the
  dimension you assume is irrelevant (a 2×N probe), and pair the RED spec with the neighbouring
  config that passes.
- **A widened schema can already be GREEN.** After adding an enum value or a union arm, run the
  criterion with `E2E_RUN_FIXME=1`; a passing criterion is written as `test(` and folded now.
- **Boot refusals look like RED**, and neither `tsc` nor `--list` catches them. Run it with
  `E2E_RUN_FIXME=1`.

## Ids and story files

- **A spec id can be taken where you do not look**: claimed on `main` in another file, or in a
  story with no spec yet. Allocate with `bun run ids:next`; a `specs/`-only grep is no check.
- **Each story of a multi-story file maps to its own title-slug spec file**; the id prefix binds
  the story's file. Deferred ids go as bullets, not rows.
- **A story at 50 acceptance criteria** takes a new one by widening a row whose criterion it
  extends, or in a sibling sub-story file with its own spec file.
- **Grep `FEATURES.md` for `Planned (`** before naming an option: a planned story may already fix
  the key.
