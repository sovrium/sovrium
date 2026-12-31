# Home file, server mode and boots

Standing rule: **a new scenario grows the spec file that already exercises
its surface.** Every extra file costs a worker its fixture setup on every CI run, and every
extra regression costs its boots; that is how the suite once reached hundreds of same-config
re-boots.

**Contents:** Find the home file · The four criteria for a new file · Server mode · Boot hygiene inside the one regression · Fold rule · App specs

## Find the home file

1. `rg -l "<SPEC-ID prefix>" specs` — the file holding the criterion's id siblings.
2. Else `rg -l "<schema key, route or CLI verb>" specs/<dir>` in the domain whose code the
   scenario exercises.
3. Else the file the user story's acceptance-criterion table already cites.
4. Count the home file's **regression boots now**: every `startServerWithSchema`, other
   `start*` fixture and restart inside its `@regression` body; a call inside a loop counts per
   iteration. The hand-off reports before → after.

`rg` silently misses any pattern containing `$` (`$session`, `$record`, `$t:`). For those, use
`grep -a` with the `$` escaped, and treat an empty `rg` as no evidence.

## The four criteria for a new file

Name the one that applies in the hand-off.

| # | Criterion | Example |
|---|---|---|
| 1 | **A gate demands it**: `Spec Mirror` or `Variant Coverage` in `SPEC-WARNINGS.md` (a new `AppSchema` property or union variant has no mirror file) | a new `connections` variant |
| 2 | **No home exists**: the three searches return nothing anywhere under `specs/` | a genuinely new surface |
| 3 | **A different tier**: a `@packaging` binary-tier scenario, or a snapshot assertion, which belongs only in the surface's gated baselines file (`requireSnapshotGate()`, `.claude/rules/e2e-snapshots.md`) | a pixel baseline |
| 4 | **A whole-file server mode**: every boot must spawn (`startAuthenticatedServerWithSchema`, `startBootstrapServer`, `startCliServerWithConfig`, `generateStaticSite`, `--watch` or the dev clock, `@packaging`, anything under `specs/cli`) and the home file runs `serverMode: 'inprocess'` | a `generateStaticSite` export |

A user story's spec path is a pointer, not a licence: a story that cites a file which does not
exist yet does not by itself justify creating it (see the progress-warnings skill).

**Not criteria.** A different auth mode, an env toggle, a different role, a different seed, an
empty store, a server restart, a new user story, "the file is getting long". Each is a
**reboot step** inside the existing regression: the step boots its own config with
`startServerWithSchema(otherConfig, { freshDatabase: true })`, or restarts on the same database
when the restart is the subject.

A single spawn-only **step** is not criterion 4: it stays in its home file and boots that one
step with `startServerWithSchema(schema, { mode: 'spawn' })` (a boot refusal, a stdout read, an
env latched into module state, a second database engine).

## Server mode

A new file opens with `test.use({ serverMode: 'inprocess' })` (ADR-047). The canonical matrix is
the "Server mode matrix" section of
`docs/architecture/testing-strategy/09-test-execution-strategies.md`, with the `serverMode` doc
comment in `specs/fixtures/types.ts` as the code-side copy. Read them there; in short:

- **`mode: 'spawn'` on one call** for a boot refusal, server stdout (`serverOutput`),
  `TRUSTED_PROXY_HOPS`, and any env var a module latches at boot (AI, office and storage
  providers, `ECO_*`, `MCP_*`, CORS, the private-network flags). In-process boots also skip
  the boot gates (AI gate, MCP env validation, instance gate), so a refusal step must spawn.
- **The database engine binds per worker.** The first engine an in-process worker boots stays
  bound; a second is refused (`specs/fixtures/inprocess-engine-binding.ts`). Any SQLite boot
  counts: `databaseEngine: 'sqlite'`, **`useDatabase: false`** (a private SQLite file, not "no
  database"), `eachDialect`, `rawDatabaseUrl`. Such a boot lives in a spawn file or takes
  `mode: 'spawn'`.
- **A CLI child beside an in-process server is fine**: every CLI helper starts from
  `childBaseEnv()` (`specs/fixtures/inprocess-env.ts`).
- **A spec about `sovrium` finding a config, or refusing to, owns its working directory.** From the
  repository root it measures the harness. Discovery: `startCliInDirectory(dir)`, which passes no
  config argument and blanks `APP_SCHEMA` and `APP_SCHEMA_FILE`. A refusal:
  `captureCliCommand('start', [], { cwd: dir, env: { APP_SCHEMA: '', APP_SCHEMA_FILE: '' } })`.
- **`databaseEngine: 'sqlite'` is not the zero-config install.** It sets `DATABASE_URL` to a file. To
  test an unset variable, boot with `{ rawDatabaseUrl: '', env: { SOVRIUM_DATA_DIR: dir } }` and seed
  through the API: `executeQuery` then reaches another database than the app's.
- **A file stays on spawn** only when every boot needs it (criterion 4).
- **Never flip an existing file's mode** during feature work: the migration runs in its own
  measured lanes.

## Boot hygiene inside the one regression

- Same-config steps sit **contiguously** so one boot serves them; a re-boot of an identical
  config carries a comment saying why (it is the restart under test).
- An identical re-boot passes `reuseIfSame: true` (`specs/fixtures/server-reuse.ts`) unless the
  restart is the subject. It keeps in-memory rate-limit budgets, so sign-in or change-email
  re-boots stay real, with a reason comment. It refuses the options that force a real boot.
- **Append new steps at the end.** A step inserted between two steps that share a boot reddens
  the later one.
- **9-boot review threshold**: past 9, stop and review before writing (reorder, share boots),
  and only then consider a measured `suite-perf` split. Record the decision in the hand-off.

## Fold rule

- **Regression GREEN, you add a RED @spec**: the @spec stays `test.fixme`, the regression is
  untouched, no `red-rollup` split. `bun run progress` exempts `test.fixme` ids from regression
  coverage by design; `spec-implementer` adds the step in the commit that removes the `.fixme`.
- **A new file, or a regression still `test.fixme`**: the steps go into that one regression
  (`regression-test-generator`, generate or update mode).
- **`// REGRESSION-SPLIT: red-rollup`** only when the user asks to pin a RED rollup, and it works
  only over `test.fixme` ids. `suite-perf` needs a measured duration, `dialect` a genuine engine
  split. The reasons and end conditions are `regression-test-generator`'s "One Regression Per
  File" section.

## App specs

| | Console (this repository) | A demo template (this repository) |
|---|---|---|
| Stories | `docs/user-stories/as-business-admin/admin/console/` | `docs/user-stories/template-apps/<slug>/stories.md` |
| Specs | `specs/admin/console/` | `specs/templates/<slug>/<slug>.spec.ts` |
| Validate | `bun run src/cli/index.ts validate src/admin/app.ts` | `bun run src/cli/index.ts validate src/templates/<slug>/app.yaml` |
| Live preview | `bun run app:admin` (sign in first, `.claude/rules/app-preview.md`) | `bun run app:template <slug>` |

Author against **observed** behaviour: boot the preview, read the live DOM with the Playwright
MCP (`browser_snapshot` for exact roles and names), then write the spec. A template spec boots
and seeds in `beforeAll` through `startCliWithConfigFile(templateConfig('<slug>'), { env })` and
`captureCliCommand('seed', …)` (`specs/fixtures/cli.ts`, `specs/fixtures/templates.ts`), keeps one
`@regression` per template with the storyline as steps, and writes no internal id into
`src/templates/` (`sovrium init` copies those files into a stranger's project). A template's
`parity/` folder is a harness report and a canvas board is generated: neither is a spec.
