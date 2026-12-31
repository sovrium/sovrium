import { fileURLToPath } from 'node:url'
import { defineConfig, devices } from '@playwright/test'
import { dialLocalhostWhereServersBind } from './specs/fixtures/localhost-address'
import { describeSuiteBudget, resolveSuiteBudget } from './specs/fixtures/suite-budget'
import { TEST_ENCRYPTION_KEY, UPDATE_CHECK_OFF_ENV } from './specs/fixtures/test-constants'

/**
 * Read environment variables from file.
 * https://github.com/motdotla/dotenv
 */
// import dotenv from 'dotenv';
// import path from 'path';
// dotenv.config({ path: path.resolve(__dirname, '.env') });

/**
 * Provide a deterministic E2E encryption key BEFORE any module loads
 * `@/infrastructure/crypto/token-encrypt` (which fixtures/connections.ts pulls
 * in via fixtures.ts re-exports). Without this, every Playwright worker logs
 * the dev-fallback warning at module init. Mutating process.env here
 * propagates to globalSetup AND every worker, silencing the warning at the
 * source rather than after-the-fact.
 */
if (!process.env.SOVRIUM_ENCRYPTION_KEY) {
  // eslint-disable-next-line functional/immutable-data, functional/no-expression-statements -- process.env mutation is the documented Playwright pattern for propagating env to workers
  process.env.SOVRIUM_ENCRYPTION_KEY = TEST_ENCRYPTION_KEY
}

/**
 * The engine's release check is OFF for the whole run (ADR-036 A5): the runner,
 * every worker, every in-process server and every child spawned from
 * `childBaseEnv()`. Set unconditionally, not "when unset": a developer's shell
 * that exports `SOVRIUM_UPDATE_CHECK=on` must not send every test boot to
 * GitHub. A spec turns it back on through its own `env`, which every fixture
 * spreads last. Rationale: `UPDATE_CHECK_OFF_ENV` in specs/fixtures/test-constants.ts.
 */
// eslint-disable-next-line functional/immutable-data, functional/no-expression-statements -- process.env mutation is the documented Playwright pattern for propagating env to workers
process.env.SOVRIUM_UPDATE_CHECK = UPDATE_CHECK_OFF_ENV.SOVRIUM_UPDATE_CHECK

/**
 * Dial `localhost` first at the address a server bound to `localhost` takes, in the
 * runner and every worker: `::1` where the machine names it `localhost`, else 127.0.0.1.
 *
 * It matters for the specs that keep the name `localhost` on purpose: the
 * strict transport posture (a public `BASE_URL`), whose `Secure` session
 * cookie Playwright's cookie jar sends over plain http to `localhost` only
 * (`clientHostForServerEnv` in specs/fixtures/server.ts), and the specs that
 * start the product on its default bind. Either fixed order is wrong somewhere:
 *
 * - `ipv4first` on a machine whose server took `::1` reaches ANOTHER program whenever one
 *   holds the same port on 127.0.0.1, and the spec reads that program's 404 as its own
 *   server's (`specs/fixtures/localhost-address.ts` says why the numbers do meet).
 * - `ipv6first` on a host whose network DROPS a connect to `::1` hangs it instead of
 *   refusing it: Playwright's API request client (`dualStackLookup` in playwright-core)
 *   falls back only after `autoSelectFamilyAttemptTimeout`, at least 5 s, on EVERY new
 *   connection.
 *
 * The host name in the URL is unchanged, so that cookie still travels; only the address
 * tried first moves. Chromium resolves on its own, `::1` first with its own fallback, so
 * `page` is untouched. `specs/fixtures/localhost-address.test.ts` holds this line.
 */
dialLocalhostWhereServersBind()

/**
 * Pin the timezone for the runner, every worker, and every server the fixtures
 * spawn.
 *
 * ~15 specs under `specs/tables/field-types/**` read a date column back and format it
 * with `toLocaleDateString('en-CA')`, which yields `YYYY-MM-DD` in the HOST's zone. The
 * driver is not the moving part: `bun-sql` decodes both `date` and `timestamptz` as the
 * same UTC-midnight instant under `TZ=UTC`, `Europe/Paris` and `America/Los_Angeles`.
 * What shifts the calendar day is a LOCAL getter (`toLocaleDateString`, `getDate`, …)
 * applied to that instant in the spec — it reads the PREVIOUS day anywhere west of
 * Greenwich. CI runs in UTC and would never show it; a developer machine in, say,
 * `America/Los_Angeles` would.
 *
 * UTC is the pin because it is what CI runs in and what the committed expectations
 * encode. `specs/tables/field-types/cross-cutting/ timezone-handling.spec.ts` warns
 * about this hazard for its own assertions; pinning here extends that guarantee to the
 * whole suite instead of leaving it to each spec. Set `TZ` explicitly to run against
 * another zone deliberately.
 */
if (!process.env.TZ) {
  // eslint-disable-next-line functional/immutable-data, functional/no-expression-statements -- process.env mutation is the documented Playwright pattern for propagating env to workers
  process.env.TZ = 'UTC'
}

/**
 * Node's `node:sqlite` (used by specs/fixtures/database.ts to read the SQLite test DB)
 * can emit a one-time ExperimentalWarning per worker on `new DatabaseSync()`. Disable
 * just that warning class via NODE_OPTIONS so it reaches every worker child process.
 * Append (don't assign) to preserve CI's --dns-result-order=ipv4first.
 */
const EXPERIMENTAL_SQLITE_FLAG = '--disable-warning=ExperimentalWarning'
if (!process.env.NODE_OPTIONS?.includes(EXPERIMENTAL_SQLITE_FLAG)) {
  // eslint-disable-next-line functional/immutable-data, functional/no-expression-statements -- process.env mutation is the documented Playwright pattern for propagating env to workers
  process.env.NODE_OPTIONS = `${process.env.NODE_OPTIONS ? `${process.env.NODE_OPTIONS} ` : ''}${EXPERIMENTAL_SQLITE_FLAG}`
}

/**
 * The run's `globalTimeout`, chosen per kind of run (CI shard, local full suite, any
 * other local run) — rationale in `specs/fixtures/suite-budget.ts` and in the comment
 * on `globalTimeout` below. The release-only full suite names its budget at the head of
 * its log (stderr, main process only, so the workers re-loading this file stay silent
 * and a stdout reporter stays parseable), so a `Timed out waiting Ns` at the end of a
 * two-hour log is read against its source.
 */
const SUITE_BUDGET = resolveSuiteBudget(process.env)
if (SUITE_BUDGET.kind === 'full-regression' && process.env.TEST_WORKER_INDEX === undefined) {
  // eslint-disable-next-line functional/no-expression-statements -- a one-line notice at config load is the only hook that precedes the run
  process.stderr.write(`${describeSuiteBudget(SUITE_BUDGET)}\n`)
}

/**
 * Fake microphone for the speech-to-text specs (ADR-037).
 *
 * Chromium replaces every capture device with a fake one, auto-accepts the
 * permission prompt, and feeds `getUserMedia({ audio: true })` from the
 * committed speech fixture (2.5 s of 16 kHz mono 16-bit PCM, regenerable with
 * `bun run specs/fixtures/audio.ts`). The file LOOPS: a recording longer than
 * 2.5 s wraps around to the start rather than falling silent.
 *
 * No `%noloop` suffix, deliberately. Chromium 148 did not honour it (the stream read a
 * steady tone past the fixture's end with and without it); later builds are not probed.
 * Appending it therefore buys nothing and makes the path something other than the file
 * on disk. A spec that needs silence after the speech must stop the recorder itself.
 *
 * The path is absolute and resolved from THIS file, never from the cwd: the
 * flag is read by the browser process, whose cwd is not the repository's.
 *
 * Permission is granted by `--use-fake-ui-for-media-stream`, NOT by
 * `contextOptions.permissions`: `specs/fixtures.ts` overrides the `context`
 * fixture with a bare `browser.newContext()`, which drops every context-level
 * `use:` option. Launch arguments are browser-level and survive it.
 */
const FAKE_MIC_WAV = fileURLToPath(
  new URL('./specs/fixtures/audio/reunion-lundi.wav', import.meta.url)
)

/**
 * See https://playwright.dev/docs/test-configuration.
 */
export default defineConfig({
  testDir: './specs',
  /*
   * The E2E suite is `*.spec.ts` and nothing else.
   *
   * Playwright's default `testMatch` is `**\/*.@(spec|test).?(c|m)[jt]s?(x)`, which
   * collects `*.test.ts` too — so a Bun unit test placed under `specs/` would be handed
   * to Playwright, which would fail on its `bun:test` import. The repository's own law
   * is filename-based (`*.test.ts` is Bun Test, `*.spec.ts` is Playwright, whatever the
   * directory), and this makes the runner agree with it.
   */
  testMatch: '**/*.spec.ts',
  /*
   * Exclude AWS SDK / aws-crypto packages from Playwright's TS transpiler.
   *
   * Playwright's loader resolves the modules that test fixtures pull in. KEEP THIS
   * BLOCK even though `src/` does not import the AWS SDK: the S3 storage provider runs
   * on `Bun.S3Client`, but `specs/fixtures/storage.ts` and
   * `specs/ci/setup-shared-containers.ts` import `@aws-sdk/client-s3` (a devDependency)
   * for the bucket-level and batch operations Bun exposes no equivalent of, so every S3
   * spec loads it. `@aws-sdk/client-s3` transitively requires `@aws-crypto/crc32c`,
   * whose package SHIPS BOTH built JS (`build/main/index.js`, the `main` entry) AND its
   * original `src/*.ts`. A loader that prefers the co-located `.ts` source over `main`
   * hands raw TypeScript to a CJS loader, which crashes with "Unexpected module status
   * 3". This is a known aws-sdk-js-v3 / aws-crypto loader hazard, independent of the
   * aws-sdk version.
   *
   * Marking these packages `external` tells Playwright NOT to transpile or re-resolve
   * their imports: the runtime loads them natively via require(), which honors the
   * `main` field and picks `build/main/index.js`. The S3 client is already plain JS in
   * `dist-cjs/`, so no test code loses TS support.
   *
   * VERSION PIN (CRITICAL): `@playwright/test` + `playwright` are pinned to an EXACT
   * 1.66.1 in package.json (they move in lockstep with the browser revision). A bump
   * can change how a dependency's co-located `src/*.ts` is resolved (KEEP the
   * `external` entries), which address is tried first for `localhost`, the default path
   * of a cookie and the emulated device; and a new browser makes every tracked `-linux`
   * PNG stale until update-snapshots.yml regenerates them on the Linux runner.
   *
   * ADDRESS: the spec fixtures bind AND address the test server as 127.0.0.1 by default
   * (`TEST_SERVER_BIND_HOST` in specs/fixtures/server.ts, spawn and in-process modes).
   * Two deliberate exceptions keep `localhost`: a STRICT transport posture (a
   * non-loopback `BASE_URL` or bind, no `SOVRIUM_ALLOW_INSECURE`), because Playwright's
   * request cookie jar sends a `Secure` cookie over plain http to `localhost` only,
   * never to 127.0.0.1; and specs that spawn their own CLI server to assert the default
   * banner (their clients are Bun `fetch`).
   *
   * STANDING RULE: a browser, Playwright or runner bump is validated by a TIMING probe
   * on the CI runner (`specs/authentication`, before and after), not only by "the suite
   * lists and one domain passes": a cost of the runner's own network does not reproduce
   * on a laptop. And a new fixture addresses the server through
   * `TEST_SERVER_BIND_HOST`, not `localhost`, outside those two exceptions.
   *
   * RUNTIME: this runner runs under BUN. See ADR-028 and its decision reversal in
   * docs/architecture/decisions/028-playwright-runner-stays-on-node.md.
   *
   * HOW TO SPELL IT: `bun --bun ./node_modules/.bin/playwright test`. NOT `bunx
   * playwright`, and NOT the bare CLI path: that shim symlinks to a file whose shebang
   * is `#!/usr/bin/env node`, so both of those silently hand the run back to Node.
   * Every entry point (scripts/dev/e2e-run.ts, the CI workflows, check-quality.ts's
   * smart-E2E branch) spells it the long way for exactly this reason.
   *
   * ONE CONSEQUENCE worth knowing. Bun auto-loads `.env`, which Node does not, so
   * env-gated specs EXECUTE locally, including ones that make live third-party calls
   * when their credentials sit in a developer's `.env`.
   *
   * `scripts/quality/check-e2e-ran.ts` is the guard against a run that is green because
   * it ran nothing: a bad `--grep`, a testDir move, or a globalSetup that throws after
   * the reporter attaches all produce it.
   */
  build: {
    external: ['**/node_modules/@aws-crypto/**', '**/node_modules/@aws-sdk/**'],
  },
  /*
   * Global timeout for entire test suite (55 min per CI shard, 150 min for the
   * local full suite under SOVRIUM_FULL_REGRESSION=1, 60 min for every other
   * local run). The values live in `specs/fixtures/suite-budget.ts`.
   *
   * THE INVARIANT, on CI — three nested caps:
   *
   *   globalTimeout (55 min, here)
   *     < the `Run the E2E tests` step's `timeout-minutes` (60)
   *     < the `e2e` job's `timeout-minutes` (75), both in .github/workflows/ci.yml
   *
   * The gaps are not slack: the install, the binary build and the containers sit
   * between the step cap and the job cap. Whichever cap is LOWEST wins, and only
   * globalTimeout winning is graceful: the step or job cap hard-kills the
   * process — no teardown, no report, no trace. Raise all three together,
   * outermost first. `suite-budget.test.ts` holds the order.
   *
   * LOCALLY: 60 min. A run with no ceiling cannot distinguish "slow" from "frozen" (a
   * host that slept inside it, say), and it burns the night either way. The wall sits
   * far above a healthy domain sweep, so it only ever fires on a genuine pathology.
   *
   * The cost: a suite killed at the wall reports less than it knows, because the
   * teardown is cut off. That is accepted deliberately. Raise it if a healthy local
   * sweep ever approaches the wall; do not remove it.
   *
   * THE LOCAL FULL SUITE (SOVRIUM_FULL_REGRESSION=1, unsharded, release-only) gets 150
   * min of its own; domain sweeps (≤ 60 spec files) and single-file runs keep 60. On CI
   * each shard is a separate Playwright process with its own 55 min, and `CI` wins over
   * the full-suite variable.
   */
  globalTimeout: SUITE_BUDGET.globalTimeoutMs,
  /*
   * Per-test timeout: 180s, DELIBERATELY THE SAME ON CI AND LOCALLY.
   *
   * The per-test budget belongs to the TEST, not the platform: a regression test that starts
   * dozens of server processes costs the same on a laptop as on a runner. A lower local value
   * would red locally on specs that pass on CI, which trains everyone to discount the gate,
   * and a split base leaks into every override: a `test.describe.configure({ timeout })`
   * meant to raise one side lowers the other.
   *
   * The in-file `test.setTimeout(...)` calls apply on both platforms and remain the mechanism
   * for genuinely heavy tests. This value is only the FALLBACK: a runaway-catcher, not a
   * budget.
   *
   * The cost: a genuine HANG reports in 180s. Bounded and rare: `expect.timeout` stays 10s,
   * so ordinary assertion failures still fail in ~10s; only a true hang burns the full
   * budget.
   */
  timeout: 180_000,
  /* Global setup for database testcontainers (teardown handled by setup return value) */
  globalSetup: './specs/global-setup.ts',
  /* Global teardown for emergency process cleanup */
  globalTeardown: './specs/global-teardown.ts',
  /* Run tests in files in parallel */
  fullyParallel: true,
  /* Fail the build on CI if you accidentally left test.only in the source code. */
  forbidOnly: !!process.env.CI,
  /* Retry on CI: `CI_RETRIES`, else 2. Never locally. */
  retries: process.env.CI ? parseInt(process.env.CI_RETRIES || '2', 10) : 0,
  /*
   * Workers on CI controlled by CI_WORKERS env var (the `e2e` job of .github/workflows/ci.yml).
   * Each E2E shard sets CI_WORKERS=2: its machine has 4 vCPU and 16 GB, and each worker
   * spawns a Hono server + Chromium + a test database. Local dev defaults to 6.
   *
   * LOCAL `6` IS NOT INNOCENT: an unattended sweep can put a laptop to sleep, and a sleep
   * freezes exactly `workers` tests; one longer than MinIO's 15-minute SigV4 window then makes
   * every test server in the window refuse to boot.
   *
   * `scripts/dev/e2e-run.ts` holds a `caffeinate` power assertion for every local run, which
   * removes the idle and maintenance sleeps outright. It CANNOT remove a thermal emergency:
   * macOS forces those regardless of any assertion.
   *
   * DO NOT lower this to 4 pre-emptively — nothing here measures 6 as too many
   * on an awake machine, and fewer workers lengthen every local sweep. The
   * trigger is specific: a CAFFEINATED run that still shows `Dark Wake Thermal
   * Emergency` in `pmset -g log`. At that point measure 4 against 6 on the same
   * spec set and let the numbers decide. Until then this stays 6.
   */
  workers: process.env.CI ? parseInt(process.env.CI_WORKERS || '4', 10) : 6,
  /* Reporter to use. See https://playwright.dev/docs/test-reporters
   *
   * On CI, `dot` names a failing test only in the end-of-run epilogue, so a red
   * in an hour-long sweep stays anonymous until the run ends. The live failure
   * reporter (scripts/test/e2e-live-failure-reporter.ts) prints one short block
   * per failed attempt (and one line per flaky pass) the moment it settles,
   * without echoing stdout/stderr, so it leaves `quiet` below intact. CI's E2E
   * step passes `--reporter=` on the command line, which REPLACES this list, so
   * the reporter is named there too (.github/workflows/ci.yml). */
  reporter: process.env.CI
    ? [['dot'], ['./scripts/test/e2e-live-failure-reporter.ts'], ['html', { open: 'never' }]]
    : [['list'], ['html']],
  /*
   * Stop the reporter ECHOING every test's stdout/stderr on CI.
   *
   * WHAT IT ACTUALLY DOES — and the reason this is capture, not deletion.
   * `quiet` is read in exactly one place per terminal reporter: the `_dumpToStdio`
   * / `onStdOut` guard that writes a worker's chunk straight to the job's
   * terminal. Everything UPSTREAM of that guard is untouched:
   *
   *   - `result.stdout.push(chunk)` runs in the dispatcher, BEFORE any reporter is
   *     called, so the JSON report (`--reporter=json`, uploaded with the traces when a
   *     shard fails) still carries every chunk of every test, passing or failing.
   *   - `TerminalReporter.onStdOut` still calls `_appendOutput`, so the HTML
   *     report's per-test output pane is unaffected too.
   *   - The failure epilogue — the numbered failure list, each error message, its call
   *     log, the source excerpt, the stack, and the attachment paths
   *     (`test-failed-1.png`, `error-context.md`, `server-N-logs.txt`) — is built from
   *     `result.errors` / `result.attachments` and never from the echo.
   *
   * So nothing is lost.
   *
   * WHY IT IS WORTH DOING. Every test boots servers, and every boot prints migrations,
   * bootstrap-admin, CSS, the Hono request log and `[server]
   * listening`/`stopping`/`stopped`. Over a full sweep that is tens of thousands of
   * lines burying the dot progress, the failure list and the summary, with the dots
   * themselves interleaved mid-line.
   *
   * WHY THE CHATTER REACHES THE TERMINAL AT ALL. The SPAWNED server path
   * (`specs/fixtures/server.ts`) pipes its child's stdio into a `ServerLogBuffer` and
   * prints nothing unless `DEBUG=sovrium:server`. `serverMode: 'inprocess'` has no
   * child: the server runs INSIDE the Playwright worker, so its `console.log` is worker
   * stdout, which Playwright forwards to the reporter.
   *
   * SCOPE. CI only — a local single-file run wants the interleaved server log,
   * and the `list` reporter attributes it to a test. `E2E_VERBOSE_STDIO=1`
   * restores the echo on CI without a code change, for the one run where the
   * artifact is not enough.
   *
   * NOT the same thing as muting `console.error` in a fixture: this changes who PRINTS,
   * never what the product emits, so a real product error still lands in the JSON
   * report, in the HTML report, and — attributed to its test rather than interleaved —
   * in the `Report the failures` workflow step that reads that JSON back
   * (`scripts/harness/report-e2e-failures.ts`).
   */
  quiet: !!process.env.CI && process.env.E2E_VERBOSE_STDIO !== '1',

  /*
   * Snapshot configuration — LIVE, behind a gate
   *
   * Visual (`toHaveScreenshot`) and ARIA (`toMatchAriaSnapshot`) baselines live in a
   * handful of dedicated `*baselines.spec.ts` files. Each wraps its tests in
   * `requireSnapshotGate()` (specs/fixtures/snapshots.ts), so they are SKIPPED unless
   * `SOVRIUM_SNAPSHOTS=1`. Three ways to run them:
   *
   *   - no env (every developer run, `bun run quality`'s Smart E2E): skipped,
   *     green, nothing read or written under `specs/`;
   *   - `SOVRIUM_SNAPSHOTS=1`: asserted against the committed baselines. CI's E2E job
   *     sets it automatically once a `-linux` baseline is tracked
   *     (.github/workflows/ci.yml, "Run the E2E tests");
   *   - `SOVRIUM_SNAPSHOTS=1 UPDATE_SNAPSHOTS=true`: minted. Only
   *     `.github/workflows/update-snapshots.yml` does this, on the linux/amd64 runner,
   *     `--workers=1`, dispatched on a pushed branch. Nothing mints baselines on macOS
   *     (scripts/dev/e2e-run.ts refuses a snapshot update off Linux, and `.gitignore`
   *     drops a stray `-darwin` file).
   *
   * Contract: docs/architecture/testing-strategy/19-per-platform-snapshots.md and
   * .claude/rules/e2e-snapshots.md.
   */
  snapshotDir: './specs',
  // `{-platform}` stays in the path, for ARIA files too (they resolve through this
  // same template, so no separate `expect.toMatchAriaSnapshot.pathTemplate`).
  // The canonical set is `*-chromium-linux.*`, produced by the runner. A gated run
  // on macOS therefore looks for `*-chromium-darwin.*`, finds nothing, and FAILS
  // on "missing" — which is the correct answer: it never compares macOS pixels
  // against Linux ones and calls the font-rendering difference a regression.
  // (A darwin set is not kept: emulated amd64 Chromium segfaults under QEMU on
  // Apple Silicon, so a Mac cannot produce the canonical image, and a second
  // per-OS set is a second thing to keep in sync for no CI benefit.)
  snapshotPathTemplate:
    '{snapshotDir}/{testFileDir}/__snapshots__/{testFileName}-snapshots/{arg}{-projectName}{-platform}{ext}',

  /*
   * Update snapshots settings.
   *
   * `'none'` unless `UPDATE_SNAPSHOTS=true`: a missing baseline is a FAILURE and writes
   * nothing. `'missing'` would write a baseline on any gated local run: a macOS
   * `SOVRIUM_SNAPSHOTS=1` run would mint a darwin set as a side effect of asserting.
   * (Since Playwright 1.64 the unset mode is named `'default'`, and `'missing'` passes
   * a run that only creates baselines; neither changes `'none'`.) A CLI
   * `--update-snapshots[=mode]` still overrides this; the regenerator passes `=all`.
   */
  updateSnapshots: process.env.UPDATE_SNAPSHOTS === 'true' ? 'all' : 'none',
  ignoreSnapshots: process.env.IGNORE_SNAPSHOTS === 'true',

  /* Default timeout and screenshot comparison settings */
  expect: {
    timeout: 10000,
    toHaveScreenshot: {
      /*
       * Default visual comparison options.
       *
       * The jitter figures below come from an earlier set of baselines, not from the
       * tracked one: re-derive them from CI runs before tuning these values.
       *
       * RATIO is the binding gate, not a tiny absolute pixel count. Rationale: visual
       * baselines are captured serially (update-snapshots.yml runs --workers=1) but CI
       * validates them under parallel load (`ci.yml` runs several workers). Sub-pixel
       * render jitter under contention — font anti-aliasing, drop shadows, focus rings,
       * chart SVG paths — produces a diff band that scales INVERSELY with crop size:
       * large crops jitter at a low ratio (0.01 to 0.06), but SMALL crops carry the
       * same absolute jitter over far fewer total pixels and so show a much higher
       * ratio (a ~21k-px popover crop jitters 0.11–0.13 across runs). A strict ABSOLUTE
       * cap (100 pixels, say) is trivially exceeded by this jitter on any non-trivial
       * surface, hard-failing a rotating set of snapshots per CI run.
       *
       * Playwright AND-combines maxDiffPixels and maxDiffPixelRatio (BOTH must
       * pass), so a strict cap silently defeats a generous ratio. We make the
       * RATIO the primary gate at 20% — comfortable headroom over the worst
       * observed jitter (0.13 on the smallest crops), yet still well below any
       * real regression: on these small/medium crops a genuine restyle shifts
       * dimensions or moves 50%+ of pixels, and on large crops the absolute cap
       * below provides the complementary bound. The 5000-px absolute fallback
       * never binds before the ratio on tiny crops while still catching
       * pixel-level drift on large ones. threshold (per-pixel color
       * sensitivity) is left at 0.2.
       *
       * NOTE: per-call SHOT/override configs in design-system specs set only
       * maxDiffPixels (e.g. ui-kit.spec.ts, contract-tenant-override.spec.ts);
       * they inherit this 20% ratio, which is intentional and sufficient.
       */
      maxDiffPixelRatio: 0.2,
      maxDiffPixels: 5000,
      threshold: 0.2,
      animations: 'disabled',
      scale: 'css',
    },
  },

  /* Shared settings for all the projects below. See https://playwright.dev/docs/api/class-testoptions. */
  use: {
    /* Base URL to use in actions like `await page.goto('')`. */
    // baseURL: 'http://localhost:3000',

    /* Fast-fail hung navigations/actions: bound a SINGLE operation so a genuine
     * hang fails in ~45s instead of burning the full per-test budget
     * (120-240s) x retries. These do NOT shorten test.setTimeout — slow-but-
     * passing spawn-bound regression tests keep their budget. CI values are
     * generous (a cold server start can precede the first goto). */
    navigationTimeout: process.env.CI ? 45_000 : 15_000,
    actionTimeout: process.env.CI ? 30_000 : 10_000,

    /* Collect trace when retrying the failed test. See https://playwright.dev/docs/trace-viewer */
    trace: 'on-first-retry',

    /* Screenshot options for visual regression testing */
    screenshot: {
      mode: 'only-on-failure',
      fullPage: false,
    },

    /*
     * NO `video` here — it would be inert. `specs/fixtures.ts` overrides the `context`
     * fixture with a bare `browser.newContext()`, which bypasses Playwright's context
     * factory: `recordVideo` never reaches the browser, and neither does ANY other
     * context-level `use:` option — including the `...devices['Desktop Chrome']` spread
     * in the chromium project below. Declaring `video: 'retain-on-failure'` here would
     * produce no `.webm` file at all. Add it only together with removing that override
     * (see the trap comment above the `context` fixture in specs/fixtures.ts).
     *
     * `trace`, `screenshot`, `navigationTimeout` and `actionTimeout` above are
     * NOT affected — they are applied through the instrumentation path rather
     * than the context factory, and were verified to still take effect.
     */
  },

  /* Configure projects for major browsers */
  projects: [
    // Default - All tests (chromium only)
    {
      name: 'chromium',
      // `specs/perf/` is the performance check's own project, below: a page
      // measured for its requests must not run as an ordinary spec too.
      testIgnore: ['**/specs/perf/**'],
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: {
          args: [
            '--disable-gpu',
            '--disable-dev-shm-usage',
            '--disable-setuid-sandbox',
            '--no-sandbox',
            '--disable-web-security',
            '--disable-features=IsolateOrigins,site-per-process',
            '--disable-blink-features=AutomationControlled',
            '--font-render-hinting=none',
            '--disable-font-subpixel-positioning',
            '--use-fake-device-for-media-stream',
            '--use-fake-ui-for-media-stream',
            `--use-file-for-fake-audio-capture=${FAKE_MIC_WAV}`,
          ],
        },
      },
    },

    /* The performance check (`bun run perf:check`, docs/infrastructure/testing/performance-check.md).
     *
     * Its own project so the `@perf` tier stays outside every other run: CI's
     * sweep greps `@regression|@packaging`, a domain sweep greps `@regression`,
     * and this project collects nothing else. Never parallel: the specs
     * measure a server, and two measurements sharing the machine measure each
     * other. No retries: a retried measurement is a different measurement. */
    {
      name: 'perf',
      testDir: './specs/perf',
      // `*.perf.ts`, not `*.spec.ts`: a measurement is not an acceptance test, so neither the
      // top-level `testMatch`, the progress validator nor any `.spec.ts` gate collects it.
      testMatch: '**/*.perf.ts',
      fullyParallel: false,
      retries: 0,
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: {
          args: ['--disable-gpu', '--disable-dev-shm-usage', '--no-sandbox'],
        },
      },
    },

    /* Cross-browser testing (uncomment when needed) */
    /*{
      name: 'firefox',
      use: { ...devices['Desktop Firefox'] },
    },

    {
      name: 'webkit',
      use: { ...devices['Desktop Safari'] },
    },*/

    /* Test against mobile viewports. */
    // {
    //   name: 'Mobile Chrome',
    //   use: { ...devices['Pixel 5'] },
    // },
    // {
    //   name: 'Mobile Safari',
    //   use: { ...devices['iPhone 12'] },
    // },

    /* Test against branded browsers. */
    // {
    //   name: 'Microsoft Edge',
    //   use: { ...devices['Desktop Edge'], channel: 'msedge' },
    // },
    // {
    //   name: 'Google Chrome',
    //   use: { ...devices['Desktop Chrome'], channel: 'chrome' },
    // },
  ],

  /* Run your local dev server before starting the tests */
  // webServer: {
  //   command: 'npm run start',
  //   url: 'http://localhost:3000',
  //   reuseExistingServer: !process.env.CI,
  // },
})
