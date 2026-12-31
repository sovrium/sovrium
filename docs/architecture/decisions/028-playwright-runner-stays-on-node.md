# ADR 028: The Playwright test runner stays on Node

**Status**: Reversed: the Playwright runner runs under Bun. Read [Decision reversal](#decision-reversal-2026-09-05) first; what precedes it describes Bun 1.4.0.
**Date**: 2026-08-25
**Decision Makers**: Founder + Architecture Review
**Related**: [Testing Trophy (ADR-010)](./010-testing-trophy-strategy.md), [Packaging Tier (ADR-015)](./015-packaging-tier-binary-testing.md)

> **Status note (2026-09-07) — the screenshot specs cited as evidence no longer exist.**
> The 2026-09-05 re-evaluation below attributes five shared failures to "the design-system
> `toHaveScreenshot` specs … pre-existing darwin baseline rot." On 2026-09-07 every
> `toHaveScreenshot` and `toMatchAriaSnapshot` was deleted from the suite, along with every
> `specs/**/__snapshots__/` directory, for the design-system redesign. That measurement is a
> **dated record and stays verbatim** — it was accurate on the day and it is what the reversal
> rests on — but it is no longer reproducible, and the darwin/linux baseline-rot failure mode
> it describes cannot recur while no baselines exist.
>
> **Unaffected:** the reversal itself, and the observation that every E2E invocation in the
> repo greps `@regression` — `update-snapshots.yml` still does, and is retained (dormant) for
> the post-redesign rebuild. See
> [19 — Per-Platform Snapshots](../testing-strategy/19-per-platform-snapshots.md).
>
> **Follow-up (2026-10-13).** The regenerator is live again (shadcn parity P9), still under Bun
> and still `--grep @regression`. The rebuilt suite commits a `-linux` set only, so the darwin
> baseline-rot failure mode above stays retired.

---

## Context

Sovrium runs on Bun everywhere: the CLI, the server, the compiled binary, every
script under `scripts/`, and the unit-test runner (`bun test`). Playwright is the
one remaining tool executed under Node. During the Bun 1.4.0 upgrade the obvious
question was asked — should the E2E runner move to Bun too, and remove the last
Node dependency from the toolchain?

The answer is no, and the reason is not performance.

## The measurement

| Runtime | Command                                                                 | Result                                                |
| ------- | ----------------------------------------------------------------------- | ----------------------------------------------------- |
| Node    | `playwright test specs/theming/theme-toggle.spec.ts --grep @regression` | **1 passed**, 35.4s                                   |
| Bun     | the same spec, four different invocation forms                          | **exit 0, ZERO tests run**, ~1.4s, one line of output |

The four forms tried, all identical in outcome: `bun --bun
./node_modules/.bin/playwright`, `bun ./node_modules/.bin/playwright`, `bun
--bun ./node_modules/playwright/cli.js`, `bun ./node_modules/playwright/cli.js`.

Narrowing:

- `playwright test --list` under Bun **works** — 1196 tests collected across 938
  files. The config parses, `testDir`/`testMatch` resolve, the grep matches.
- `specs/global-setup.ts` invoked **standalone** under Bun **works completely** —
  MinIO, AI mock, webhook receiver, mock server, CSS pre-compile, and teardown.
- Under `playwright test` it prints its first line and the process ends.
- ⇒ The failure sits in Playwright's **worker orchestration** under Bun, between
  "tests collected" and "tests executed" — not in our code and not in config
  loading.

Secondary and apparently independent: under Bun, `testcontainers` cannot resolve
a Colima Docker context (all five discovery strategies "not applicable") where
Node resolves it fine. Setting `DOCKER_HOST` explicitly fixes testcontainers and
does **not** change the exit-0 behaviour.

## Why exit-0-zero-tests is disqualifying for THIS repo specifically

A tool that does not work is a minor inconvenience — you notice within a minute
and move on. This one **reports success having verified nothing**, and that is
the single defect class this repository has repeated most:

- a `--grep @regression` tag filter that selected 1 of 17 tests and printed no
  deselection notice;
- a spec-progress `✅` that only ever meant "a test with this ID exists";
- a template-helper census that went green while 46% of declared helpers were
  never registered;
- an island-bundle staleness guard that watched a file which never contains
  island code;
- `bun test --parallel` running 20 fewer tests than the serial run, faster, and
  looking greener for it.

Every one of those cost real time to discover precisely because the signal said
"fine". Adopting a runner whose failure mode is a silent green would be
installing that defect class at the root of the E2E gate — the gate that covers
~24 feature domains and is the only automated evidence the product works
end-to-end. The speed argument (~1.4s vs 35.4s) is not an argument at all: it is
the runner not doing the work.

## The `playwright@1.60.0` pin makes the ceiling lower still

> **Lifted to 1.63.0, 2026-10-05 — after a same-day re-hold.** The loader crash
> below is fixed in `1.63.0` (the whole suite lists and `specs/buckets`, S3 provider
> spec included, passes under Bun). The first lift that morning was re-held within
> hours: on the x86_64 CI runner, `1.63.0`'s first connection to `localhost` waited
> ~4 s in every step that boots a server and makes its first request (likely IPv6
> `::1` tried first, silently dropped, then IPv4). `specs/authentication`, 44 tests
> on 5 workers: 6.98 test-minutes on `1.60.0`, 13.10 on `1.63.0` with `localhost`,
> 6.56 on `1.63.0` with the server on `127.0.0.1`. The pin was lifted again once
> the spec fixtures bind and address the test server as `127.0.0.1` by default
> (`TEST_SERVER_BIND_HOST`; a strict transport posture and the default-banner CLI
> specs keep `localhost`, the former because the request cookie jar sends a `Secure`
> cookie over http only to `localhost`), accepted on a
> runner timing probe. Standing rule: a browser, Playwright or runner bump is
> validated by a timing probe on the CI runner — neither the loader crash nor the
> `localhost` cost reproduced on a laptop. The section below is the 1.60 era's record.

`@playwright/test` and `playwright` are pinned to an **exact** 1.60.0 in
`package.json`, documented in the comment block at `playwright.config.ts`.
Playwright 1.61.0 regressed its ESM loader to prefer a dependency's co-located
`src/*.ts` over its `main` build output, which defeats the
`build.external: ['**/node_modules/@aws-crypto/**', '**/node_modules/@aws-sdk/**']`
workaround and reintroduces an "Unexpected module status 3" crash on the
S3 → `@aws-crypto` chain. Verified: the `@regression` suite loads on 1.60.0 and
crashes at load on 1.61.0.

So even if the Bun orchestration bug were fixed tomorrow, the best available
outcome is "runs under Bun, on a Playwright version we cannot upgrade past". A
migration that pins us harder to a frozen dependency, in exchange for removing a
Node dependency that costs nothing today, is a bad trade.

## Decision

1. **Playwright continues to run under Node.** `bun test` remains the unit-test
   runner; `playwright test` remains a Node process. `bunx playwright` is a
   launcher, not a runtime — Bun resolves the binary and Node executes it.
2. **The failure mode gets a guard, because it is not Bun-specific.** A bad
   `--grep`, a `testDir` change, a `testMatch` that stops matching, a crashed
   worker, or a `globalSetup` that throws after the reporter attaches all produce
   the same silent green. `scripts/quality/check-e2e-ran.ts` reads Playwright's JSON
   report and fails when the executed count (`expected + unexpected + flaky`,
   excluding `skipped`) falls below a floor. It is wired in two places:
   - the CI workflow (today `.github/workflows/ci.yml`), a step after `Run E2E tests` with
     `if: always()` — **load-bearing**, because CI runs each gate individually
     rather than `bun run quality`, so a check wired only into the latter would
     never execute on the runner;
   - `scripts/quality/check-quality.ts`, the smart-E2E branch, which now emits a JSON
     report and asserts against it.

   CI had been producing that JSON report all along and nothing read it: the
   aggregate `test` job checked only `needs.e2e.result`, a job-level pass/fail,
   so zero tests plus exit 0 scored as `success`.

3. **The upstream bug is reported, not silently absorbed.** The repro is unusually
   clean and localises the fault precisely.

## Revisit trigger — a condition, not a date

Reopen this decision when **both** hold. Not either:

1. A **Bun release note names Playwright test-runner orchestration** (or worker
   spawning for third-party test runners) as fixed — not a general "improved Node
   compatibility" line, which has been true of most releases and predicts nothing
   about this failure.
2. A **Playwright release fixes the 1.61 ESM loader regression** so the
   `@aws-crypto` / `@aws-sdk` `build.external` workaround holds again, freeing us
   from the exact 1.60.0 pin.

Condition 1 alone buys a Bun-compatible runner we would have to freeze at 1.60.0
forever. Condition 2 alone changes nothing about the silent no-op. Only together
do they describe a state worth re-measuring.

When both land, the re-evaluation is a measurement, not a reading: run the full
`@regression` sweep under both runtimes and diff the **executed test-name sets**,
not the exit codes. `scripts/quality/check-e2e-ran.ts` already makes the "it ran nothing"
case loud, but a partial execution — the `bun test --parallel` shape, where 20
tests quietly vanish — would still clear a floor. Compare the sets.

## Addendum (2026-08-26)

A second read of the installed runner and of the E2E execution profile corrected
four things in the record above. The decision is unchanged; three of its stated
reasons were not.

### 1. Playwright 1.60.0 already handles Bun — and deliberately registers nothing

Verify in the installed package before trusting any prose here, including this
paragraph:

```bash
grep -n '"Bun" in globalThis' node_modules/playwright/lib/common/index.js
```

It hits inside `registerESMLoader()` (line 1180 at 1.60.0, right after the
`PW_DISABLE_TS_ESM` early return):

```js
function registerESMLoader() {
  if (process.env.PW_DISABLE_TS_ESM) return true
  if ("Bun" in globalThis) return true   // <-- registers nothing, REPORTS success
  ...
}
```

Both 1.60.0 and 1.61.0 carry this branch. So the zero-tests result was **not**
measured on a Bun-unaware runner: it was measured on a runner that detects Bun,
skips ESM loader registration on purpose, and returns `true` to its caller as
though registration had happened.

**Retract explicitly**: any reading of this ADR that
says 1.60 has "no Bun handling" is wrong. It has handling; the handling is a
short-circuit. That reframes the upstream question from "add Bun awareness" to
"the existing Bun short-circuit is now insufficient", which is a different bug
report and a different fix.

### 2. Prior art: this was filed, and closed, before Bun 1.4.0

[`oven-sh/bun#8222`](https://github.com/oven-sh/bun/issues/8222) — _"Running
Playwright tests with Bun runtime … hangs + completes with no output or
segfault"_ — was opened **2024-01-17** and closed **completed** on
**2026-07-24**, twenty-seven days before Bun 1.4.0 shipped (2026-08-20). The
symptom recorded in this ADR is the same shape as the one that issue describes.

That makes the current behaviour plausibly a **regression of that fix** rather
than a never-worked case. Still unfiled on our side; see the Filing section of
the upstream draft.

### 3. The 1.61 loader mechanism — a 30-minute experiment, not a decision

From the 1.61.0 tarball (`lib/common/index.js`, ~1162-1244):
`installTransformIfNeeded()` calls `registerESMLoader()` first. On Node ≥ 22.15,
where `module.registerHooks` exists, it takes the **synchronous** hook path and
never assigns `loaderChannel`. `installCJSHooks()` — the CJS `_resolveFilename`
hook that is what actually honours `build.external` — is skipped as a result, and
execution falls through to:

```js
Module._extensions['.ts'] = Module._extensions['.js']
```

which hands `@aws-crypto`'s co-located `src/*.ts` files to the CJS loader
untransformed. That is the mechanism behind the exact-1.60.0 pin.

`PLAYWRIGHT_FORCE_ASYNC_LOADER=1` forces the old `module.register` path, which
does set `loaderChannel` and therefore does install the CJS hooks. Recorded here
as an **experiment worth 30 minutes**, not as a decision:

```bash
PLAYWRIGHT_FORCE_ASYNC_LOADER=1 bunx playwright test specs/theming/theme-toggle.spec.ts --grep @regression
```

against a 1.62.1 install. If the suite loads, revisit-trigger condition 2 above
is satisfied by an environment variable rather than by an upstream release — and
the pin can move. Unfiled on the Playwright side.

### 4. Correction to Consequences: sharding is not the lever

On one machine `--shard` buys nothing over more workers. The levers are inside the suite: the
fixture's teardown timers, the retry guard of the server boot, and the binary build on the critical
path. ([ADR-047](./047-e2e-architecture-in-process-binary-and-gated-ci.md) later shards the suite over
several machines.)

## Consequences

- Node stays a required part of the development and CI toolchain.
- The runtime is not what determines the length of the E2E suite: the levers are inside it. See
  the Addendum above.
- Every future runner change — Bun, a Playwright major, a `testDir` move — is now
  covered by a gate that fails when the suite stops running, rather than by
  someone noticing the wall clock looked short.

---

## Re-evaluation attempt (2026-09-05)

> **The MEASUREMENT in this section stands and is the evidence the reversal rests
> on. Its RECOMMENDATION was overridden the same day** — see
> [Decision reversal (2026-09-05)](#decision-reversal-2026-09-05) below, which
> explains why the one blocker named here is a spec defect rather than a runtime
> incompatibility. The "decision STANDS" line immediately below is preserved as
> written, not corrected: it is what the measuring pass concluded before that
> distinction was drawn.

**Outcome: the decision STANDS. The runner stays on Node — but for a different
reason than the one recorded above, and by a much narrower margin.**

Run on Bun **1.4.1** (up from 1.4.0), Playwright **1.60.0**, Node **22.17.1**
control, macOS arm64, 2026-09-05.

### Trigger status

Revisit condition 1 is **met**: Bun's 1.4.1 release notes name Playwright
("Playwright now runs on Bun: run your suite with `playwright test` and a
`playwright.config.ts`"). Condition 2 is **not** met — the Playwright 1.61 ESM
loader regression is unfixed — so the exact `1.60.0` pin stays regardless of
anything below. Per the protocol above this was run as a **measurement, not a
reading**: a full `@regression` sweep under each runtime, diffing the executed
test-name sets rather than the exit codes.

### Method

Both arms ran on the **same machine, same commit, same 6 workers, same
`--grep "@regression" --reporter=dot,json`**, sequentially, never concurrently.
The single variable is the runtime binary.

The CI Node artifact was **not** used, for two reasons. The CI of the time could
not hand it out, and it would have been the wrong baseline
anyway: the newest successful CI run on `main` sits **1056 changed files
under `specs/`** away from this commit, so a set diff against it would have been
mostly spec churn. Running both arms locally also dissolves the two confounds the
protocol would otherwise have to correct for — platform gating (`process.platform`
appears in exactly one spec file, in the `@packaging` tier, outside this sweep)
and the `@packaging` subtraction (neither arm includes it).

### The measurement

| Runtime          | collected | **executed** | expected | unexpected | flaky | skipped | wall     |
| ---------------- | --------- | ------------ | -------- | ---------- | ----- | ------- | -------- |
| **Bun 1.4.1**    | 1322      | **1315**     | 1309     | 6          | 0     | 7       | 17.6 min |
| **Node 22.17.1** | 1322      | **1314**     | 1308     | 6          | 0     | 8       | 19.5 min |

Executed-name-set diff:

| Direction              | Count | Detail                                             |
| ---------------------- | ----- | -------------------------------------------------- |
| Node executed, Bun not | **0** | —                                                  |
| Bun executed, Node not | **1** | a credential-gated sandbox smoke (explained below) |
| Intersection           | 1314  | —                                                  |

**Bun executed a strict superset of Node.** Nothing silently vanished. Note that
Bun was also ~2 min FASTER on identical work, which — unlike the ~1.4 s of 1.4.0 —
is a real number about real execution.

### Three things in this ADR no longer reproduce

1. **The zero-tests no-op is GONE.** Bun 1.4.1 runs the suite. The process tree
   shows six live workers spawned as
   `~/.bun/bin/bun --bun .../playwright/lib/worker/workerProcess.js`, each
   parenting its own `chrome-headless-shell` — the exact "worker orchestration"
   step this ADR localised the 1.4.0 fault to.
2. **The testcontainers/Colima observation is GONE.** MinIO started under Bun with
   `DOCKER_HOST` **unset** and `docker context = colima`. No `DOCKER_HOST` export
   is required.
3. **Collection parity is exact.** `--list` returns byte-identical name sets under
   both runtimes (1322 rows), Bun in 4.7 s against Node's 15.3 s.

### Why it still does not flip: one deterministic Bun-specific failure

Both arms failed 6 tests. **Five are shared and identical** — the design-system
`toHaveScreenshot` specs — and are pre-existing darwin baseline rot, not a runtime
effect: linux baselines were regenerated on 2026-09-05 while darwin
baselines were last touched 2026-09-02, with the density-token and
`resolveClasses` refactors landing in between. Each runtime then has ONE unique
failure, and re-running each file once under each runtime separates them cleanly:

| Spec                                 | Bun sweep | Node sweep | Bun re-run | Node re-run | Verdict                                                         |
| ------------------------------------ | --------- | ---------- | ---------- | ----------- | --------------------------------------------------------------- |
| `cli/building-static.spec.ts:2221`   | FAIL      | pass       | **FAIL**   | pass        | **Bun-specific**, deterministic                                 |
| `admin/dashboard/global-search:1255` | pass      | FAIL       | pass (6/6) | **FAIL**    | Node-specific, reproducible; pre-existing on the CURRENT runner |

The Bun-specific one is not a flake and not a product defect. It is an assertion
that pins a **Node implementation detail**:

```ts
// specs/cli/building-static.spec.ts:2219-2221
await expect(access(join(genSiteDir, 'index.html'), constants.R_OK)).resolves.toBeUndefined()
```

`fs.promises.access()` resolves **`undefined` under Node** and **`null` under
Bun**. Reproduced in isolation, outside Playwright entirely:

```
bun  -> value=null      typeof=object     isUndefined=false
node -> value=undefined typeof=undefined  isUndefined=true
```

### The measured blast radius UNDERSTATES the real one

One failure is what the `@regression` sweep surfaced; it is not the size of the
problem. `.resolves.toBeUndefined()` sits on an `access()` call at **11 sites, all
in `specs/cli/building-static.spec.ts`**. Of those, 2221 and 3153/3154 are
`@regression` — the failure at 2221 aborted the test before it reached 3153 — and
**six more are `@spec`**, a tier this sweep never executed. So a full
`@spec` + `@regression` run under Bun would fail more sites than the one measured,
and **the `@spec` tier has never been run under Bun at all**.

The other 45 `.resolves.toBeUndefined()` occurrences are `*.test.ts` unit tests
asserting on our OWN functions. Those already run under `bun test` and are
unaffected.

### One behavioural change the switch would introduce, independent of the bug

The single set difference has a cause worth recording on its own: **Bun
auto-loads `.env`; Node does not.** The sandbox credentials of one bank connection are
present in the local `.env`, so under Bun its credential-gated smoke stopped
skipping and executed a **live round-trip against a third-party sandbox API**. It
passed. `playwright.config.ts`'s `dotenv` lines are commented out, so Bun's
auto-load is the only path. CI is unaffected — secrets arrive as real env vars and
there is no `.env` file on the runner — but on a developer machine, moving the
runner to Bun silently turns local sweeps into live third-party network calls.
That deserves an explicit decision, not a side effect.

### Verdict, and what would unblock it

The bar in this ADR is not "does it run" — 1.4.1 clears that easily and is faster.
The bar is that the runner must not change what the suite verifies. It currently
does, in a small, named, deterministic way, and in a tier that has not been
measured at all. Flipping now would trade a runner whose failure mode is
_understood_ for one carrying a known-incompatible assertion class of unmeasured
size.

To unblock, in order:

1. Fix the 11 `access()` assertions in `specs/cli/building-static.spec.ts` — they
   should assert the call does not reject, not that it resolves a particular
   sentinel. **`specs/` is owned by `product-specs-architect`**, not by the
   toolchain agent that ran this measurement.
2. Sweep the **`@spec` tier** under both runtimes and diff the executed sets, as
   done here for `@regression`. Until that exists, the Bun-vs-Node comparison
   covers roughly half the suite.
3. Decide the `.env` auto-load question deliberately.
4. Re-run this protocol. Conditions 1 and 2 of the revisit trigger are unchanged
   by any of the above — the `1.60.0` pin is orthogonal and still binding.

### A methodological note for whoever runs this next

The executed-set diff is only as good as the test identity, and the obvious
identity is wrong twice:

- **`titlePath` is NOT serialized** in Playwright's JSON report. Falling back to
  `spec.title` collapsed 1315 executed rows onto 1207 ids — 108 collisions —
  because each spec runs in two dialect lanes (`[postgres]` / `[sqlite]`)
  distinguished only by the `describe` trail, with `projectName` `chromium` for
  both. On that key an entire dialect lane could vanish and the diff would print
  nothing. Accumulate the trail from the suite hierarchy.
- **`column` differs by runtime.** Bun reports column 2 where Node reports 3 for
  the same test, so `file:line:column` makes the two sets fully disjoint.
  `file:line` + trail + title is stable across both and collision-free (1315
  rows -> 1315 unique).

`scripts/quality/check-e2e-ran.ts` reads only `stats`, so it cannot perform this
comparison; it remains the catastrophic-silence gate it was designed to be, and
this protocol remains a manual measurement on top of it.

---

## Decision reversal (2026-09-05)

**The Playwright test runner moves to Bun.** This supersedes the Decision
section above in full. Everything else in this ADR — the silent-green analysis,
the `check-e2e-ran.ts` guard, the `1.60.0` pin — survives unchanged.

### Why the one blocker did not hold

The re-evaluation above recommended holding, on a single deterministic failure.
Three things decided otherwise:

1. **The executed set is a strict SUPERSET.** Bun executed 1315 tests to Node's
   1314, with **zero** tests present under Node and missing under Bun. The
   protocol this ADR wrote for itself — diff the executed test-NAME sets, not the
   exit codes — returned the strongest possible answer. Nothing silently vanished,
   which was the entire fear.
2. **The blocker is a SPEC defect, not a runtime incompatibility.**
   `.resolves.toBeUndefined()` on `fs.promises.access()` asserts a Node **return
   value** (`undefined`) that Bun spells `null`. Neither is wrong; the test pinned
   an incidental sentinel instead of the thing it meant, which is that the call
   does not reject. The product behaves identically under both runtimes. A spec
   asserting the wrong thing is fixed in `specs/`, not routed around by freezing a
   runtime.
3. **The unmeasured `@spec` tier runs in NO pipeline.** The caution in the
   re-evaluation — six more sites of that assertion class sit in `@spec`, which
   the sweep never ran — is real but differently weighted than it looked: **every
   invocation in the repo greps `@regression`** (the CI workflow, `update-snapshots.yml`,
   `check-quality.ts`, and the `test:e2e:*` scripts). `@spec` Bun-compatibility is
   therefore a local-developer concern, covered by the same greppable pattern, not
   a gate that can go silently green.

`product-specs-architect` fixed every site of that class in `specs/` — `specs/`
is its surface, not the toolchain's — and that fix landed on `main` before this
switch was verified.

### What the reversal does NOT change

- **`scripts/quality/check-e2e-ran.ts` stays, and stays load-bearing.** The silent-green
  failure mode was never Bun-specific: a bad `--grep`, a `testDir` move, a
  `testMatch` that stops matching, a crashed worker, or a `globalSetup` that
  throws after the reporter attaches all produce it. A runtime switch is exactly
  the kind of change that could reintroduce it, so the gate matters MORE after
  this commit, not less.
- **The exact `1.60.0` pin stays**, for a reason wholly independent of the
  runtime: the Playwright 1.61 ESM-loader regression against the
  `@aws-crypto` / `@aws-sdk` `build.external` workaround is unfixed. Revisit
  condition 2 was never satisfied and is not satisfied now. Do not read this
  reversal as licence to bump Playwright.
- **The `@packaging` tier, the Testing Trophy split, and the E2E wall-clock
  levers** in the Addendum are untouched.

### Two facts about the new runtime, both measured

- **The `DOCKER_HOST` note in "The measurement" is STALE.** Under Bun 1.4.1
  `testcontainers` resolves a Colima context with `DOCKER_HOST` unset; MinIO
  started normally. No export is required.
- **Bun auto-loads `.env`; Node does not.** This is the entire cause of the
  1315-vs-1314 difference: the credential-gated sandbox smoke stopped
  skipping locally and executed a live third-party round-trip, because those
  credentials sit in a developer `.env`. CI is unaffected — secrets arrive as real
  env vars and no `.env` exists on the runner — but **on a developer machine an
  env-gated spec that used to self-skip now runs.** That is a feature for local
  fidelity and a trap for anything with side effects; a spec whose gate guards a
  live external call should say so at its `test.skip`.

### How it must be spelled — the failure mode is invisible

`node_modules/.bin/playwright` symlinks to `@playwright/test/cli.js`, whose
shebang is `#!/usr/bin/env node`. So **both `bunx playwright test` and the bare
CLI path still hand the run to NODE** — silently, successfully, with no
diagnostic. The only spelling that moves the runtime is naming the Bun binary
explicitly:

```bash
bun --bun ./node_modules/.bin/playwright test …
```

Every entry point uses that form: `scripts/dev/e2e-run.ts` (via `process.execPath`,
so the child inherits the interpreter already running the wrapper rather than a
PATH lookup), the CI workflow, `.github/workflows/update-snapshots.yml`,
and `check-quality.ts`'s smart-E2E branch. `scripts/dev/e2e-run.test.ts` asserts the
`<bun> --bun` prefix on every platform branch and asserts the CLI is never
`argv[0]` — a revert to the bare path would otherwise leave every other test in
that file green.

### What still runs on Node afterwards

Node does **not** leave the toolchain, and this ADR should not be read as having
removed it:

- **`playwright install chromium`** stays on Node deliberately. The IPv4
  workaround it needed on the CI machines of the time rides on
  `NODE_OPTIONS=--dns-result-order=ipv4first`, which Bun does not honour.
- **Chromium itself**, and every browser process Playwright spawns, is unaffected
  by any of this.
- **The CI runner** executes its own JavaScript actions
  (`upload-artifact`, checkout) under Node.
- Consequently the "removes the last Node dependency" framing in the Context
  section was never the argument for this change, and is not achieved by it. The
  argument is that the runner is now one runtime instead of two, and faster.
