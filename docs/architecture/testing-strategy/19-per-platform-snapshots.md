# Per-Platform Snapshots (`{-platform}` naming, Linux-canonical) — LIVE

> **Status: 2026-10-13 — LIVE again, behind a gate** (P9 of the shadcn parity migration,
> ADR-045). The suite was emptied on 2026-09-07 for the design-system redesign (see
> § History) and rebuilt on the shadcn anatomy, per surface, in dedicated baseline files.
> The authoring rules — which surface gets pixels, which gets ARIA only, how to write a
> baseline-bearing test — live in `.claude/rules/e2e-snapshots.md`. This page is the
> MACHINERY: the gate, the path template, who produces a baseline, and who asserts it.

## Verify, do not trust

```bash
# Every file the first two list must call requireSnapshotGate().
grep -rn 'toHaveScreenshot('    specs/ | grep -vE ':[[:space:]]*(//|\*|/\*)' | cut -d: -f1 | sort -u
grep -rn 'toMatchAriaSnapshot(' specs/ | grep -vE ':[[:space:]]*(//|\*|/\*)' | cut -d: -f1 | sort -u
git ls-files -- 'specs/*/__snapshots__/*' | wc -l    # committed baselines (0 before the first dispatch)
```

**The comment filter is load-bearing.** Many spec files still mention `toHaveScreenshot` in
PROSE (a comment recording that the spec deliberately carries no baseline). An unfiltered
`grep -rl` reads those as live assertions — and the CI regenerator's discovery grepped
exactly that way once (see § The CI regenerator).

## The gate

Every baseline-bearing `test.describe` calls `requireSnapshotGate()`
(`specs/fixtures/snapshots.ts`) first. Three ways a run meets it:

| Environment                                 | What happens                                                                          | Who runs it                                                                      |
| ------------------------------------------- | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| none                                        | baseline tests **skip** with a reason; nothing under `specs/` is read or written      | every developer run, `bun run quality`'s Smart E2E, CI before the first dispatch |
| `SOVRIUM_SNAPSHOTS=1`                       | asserted; a **missing baseline FAILS and writes nothing** (`updateSnapshots: 'none'`) | CI's E2E job once a `-linux` baseline is tracked; a developer reading a diff     |
| `SOVRIUM_SNAPSHOTS=1 UPDATE_SNAPSHOTS=true` | **minted**                                                                            | `update-snapshots.yml` on the Linux runner, and nothing else                     |

`updateSnapshots` is `'none'` unless `UPDATE_SNAPSHOTS=true` (`playwright.config.ts`). It was
`'missing'` while the suite was empty; under the gate that default would have written a
baseline on any gated local run, so a macOS assert would have minted a darwin set as a side
effect.

## Baselines are per-platform by NAME, Linux-only in fact

`snapshotPathTemplate` keeps the `{-platform}` token, and ARIA files resolve through the same
template (no separate `expect.toMatchAriaSnapshot.pathTemplate`):

```ts
snapshotPathTemplate:
  '{snapshotDir}/{testFileDir}/__snapshots__/{testFileName}-snapshots/{arg}{-projectName}{-platform}{ext}',
```

Result: `<arg>-chromium-linux.png` and `<name>.aria-chromium-linux.yml`, under
`specs/<surface>/__snapshots__/<file>-snapshots/`.

**Only the `-linux` set exists.** The deleted suite also committed a `-darwin` set from macOS
devs; the rebuild does not. A second per-OS set is a second thing to keep in sync with no CI
benefit (CI only ever reads `-linux`), and it drifted in the old suite. So:

- a **gated macOS run** looks for `-darwin` files, finds none, and fails on "missing". That is
  the intended answer: it never compares macOS pixels against Linux ones and calls the
  font-rendering difference a regression. Leave the gate off locally, or read the CI report;
- `scripts/dev/e2e-run.ts` (every `test:e2e*` script) **refuses a snapshot update off Linux**
  — any `--update-snapshots`/`-u` other than `=none`, or `UPDATE_SNAPSHOTS=true` — with exit 2;
- `.gitignore` drops `specs/**/__snapshots__/**/*-darwin.*` and `*-win32.*`, so a stray local
  file can never be committed, even by the regenerator's `git add`.

`{-platform}` is kept rather than dropped because it is what makes the macOS case fail
honestly instead of comparing cross-OS.

- `{-projectName}` keeps the `-chromium` stem; the regenerator passes `--project=chromium`, so a
  future Firefox/WebKit project cannot mint a set CI never asserts.
- `expect.toHaveScreenshot` comparison defaults live in `playwright.config.ts`. **Read them off
  the config, not off this page.** They were tuned against the pre-redesign corpus and are kept
  unchanged until the first dispatch makes the new set measurable; re-derive them from the
  first CI runs that assert it.
- The `--font-render-hinting=none` / `--disable-font-subpixel-positioning` Chromium args reduce
  _within-OS_ variance. They do not make macOS and Linux renders identical.

## The surfaces, and the guards around them

The suite is rebuilt on the shadcn anatomy, per surface, in five spec files (the authoring rules
moved here from `.claude/rules/e2e-snapshots.md` on 2026-12-04, which keeps the binding core):

| Surface                               | Spec file                                               | Baselines                  |
| ------------------------------------- | ------------------------------------------------------- | -------------------------- |
| Design-system foundations             | `specs/design-system/foundations-baselines.spec.ts`     | ARIA + pixel (light, dark) |
| Component types, by catalog category  | `specs/design-system/component-types/baselines.spec.ts` | ARIA + pixel (light, dark) |
| Theming (the kit, default and themed) | `specs/theming/baselines.spec.ts`                       | ARIA + pixel (light, dark) |
| Operator console                      | `specs/admin/console/baselines.spec.ts`                 | ARIA only                  |
| Public templates                      | `specs/templates/baselines.spec.ts`                     | ARIA only                  |

- **A missing baseline is caught locally, without a browser.** `Snapshot Baselines Present` (a
  drift check and a `release:preflight` stage) re-derives every baseline name a gated spec will
  assert and fails on an absent file, printing the `update-snapshots.yml` dispatch. A new gated
  baselines spec registers its `BaselineSet` in `scripts/drift/check-snapshot-baselines-present.ts`.
- **Baselines are never formatted.** `specs/**/__snapshots__/` is in `.prettierignore`, because
  Playwright compares the bytes it wrote and a re-indented `.aria.yml` would fail the next run
  (held by `scripts/quality/format-ignore.test.ts`, which asks `bun fmt`, the formatter that reads
  that file).
- **Capture the smallest stable region** (a component's wrapper, a landmark) after
  `settleForSnapshot(page)` (islands mounted, fonts loaded, focus cleared), never a region that
  prints the clock, a boot time or the release.
- **A baseline is never the only assertion of a behaviour**: role, accessible name, `toHaveCount`
  and computed values stay the default for behaviour, logic and specific values.

The minting procedure, from dispatch to review, is the `regenerating-snapshots` skill.

## How a baseline is produced

| Step | Who               | What                                                                                                                                                                                                                                                                                    |
| ---- | ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | the author        | adds or changes a baseline-bearing test; pushes the branch                                                                                                                                                                                                                              |
| 2    | `release-manager` | dispatches `.github/workflows/update-snapshots.yml` on that branch, `--ref <branch>` (blank `spec` = auto-discover)                                                                                                                                                                     |
| 3    | the workflow      | `SOVRIUM_SNAPSHOTS=1 UPDATE_SNAPSHOTS=true`, the discovered files' `@regression` tests, `--project=chromium --update-snapshots=all --workers=1`, then commits `specs/**/__snapshots__/**` (PNG and ARIA) back to the branch — only if that step succeeded; a failed run commits nothing |
| 4    | reviewer          | reads the PNG / `.yml` diff in that bot commit. Accepting a diff is a re-dispatch, never a hand edit                                                                                                                                                                                    |

From then on, `ci.yml`'s E2E job asserts the set on every push: it turns the gate on when
`git ls-files` finds a tracked `-linux` baseline, and leaves it off (green, tests skipped)
before the first dispatch.

The `test:e2e:update-snapshots` / `:regression` scripts set the gate and `UPDATE_SNAPSHOTS=true`
too, and therefore run only on Linux (the wrapper refuses elsewhere) and only with a `specs/`
path (the scope guard of `.claude/rules/e2e-scope.md`). They are for reproducing the
regenerator, not for producing the committed set. `test:e2e:update-snapshots:spec` was removed:
it would mint baselines inside functional `@spec` tests.

### Baselines live in `@regression`; ARIA may also be asserted in `@spec`

Pixels sit only in `@regression` tests; a `@spec` test is functional or asserts an ARIA
baseline. The regenerator runs `--grep @regression`, so every ARIA name a `@spec` asserts is
re-asserted by its file's `@regression` test — otherwise that file would never be minted.

In a `@regression` rollup each capture sits in the `test.step()` that established its rendered
state, never bare after an unrelated step; the rollup still keeps its 1:1 `test.step` per `@spec`
ID (the progress validator enforces this).

### Business-app and admin surfaces never carried pixel baselines

This rule survived the 2026-09-07 suspension and still holds: it forbids something rather than
requiring it. (The operator console's rebuilt baselines are ARIA only, for the same reason —
`specs/admin/console/baselines.spec.ts`; widening pixel coverage there is ADR-045 D9's call.)

The per-platform machinery was for **platform / design-system** surfaces
(`specs/{feature-area}/`, `specs/theming/`, `specs/design-system/`). It did **NOT** apply to
the operator console's specs: every admin spec asserting RENDERED preset UX is under
`specs/admin/console/`, and `specs/admin/` holds the platform half (the mount, the guards, the
read endpoints, the D4 cascade).

A business app is declarative config interpreted by an already-tested platform. Pixel-diffing
its surfaces means committing a baseline for the very surface whose whole purpose is that it
gets re-tuned constantly during design iteration — so `toHaveScreenshot` on it
churns on every design tweak for little value (the platform render was already covered by the
platform/design-system baselines).

**Rule for business-app surfaces:** no `toHaveScreenshot`, no full-page pixel baselines. The
structural catch is role/name/landmark locator assertions, or a file-based ARIA baseline in a
gated baselines file.

### History: why the old suite also kept a darwin set

A canonical-single-image approach (one platform-agnostic `*-chromium.png` generated on Linux,
shared by macOS and CI) was attempted and **abandoned**. It depends on a macOS dev being able
to generate/preview the Linux image locally via an emulated `linux/amd64` Playwright Docker
container — but **emulated amd64 Chromium segfaults under QEMU on Apple Silicon**
(`Received signal 11 SEGV` + `qemu rcu_read_unlock assertion failed`). Since Apple Silicon is
the primary dev platform, a canonical Linux baseline could never be produced or previewed
locally there, defeating the goal. Per-platform baselines let a Mac dev generate and commit a
real, viewable `-darwin` image natively, while CI owned `-linux`.

The only problem with per-platform baselines was _drift_ (the two sets fell out of sync because
contributors regenerated one OS but not the other). The rebuild resolves it the other way: no
darwin set at all, and no LOCAL preview of the Linux image either. The Linux image is produced
and reviewed through the regenerator's bot commit, which needs neither QEMU nor Docker. A Mac
that wants to SEE a baseline opens the committed PNG; one that wants to assert reads CI.

## The CI regenerator

`.github/workflows/update-snapshots.yml`, live. Three properties the rest of this page relies
on:

- **Discovery matches a CALL** — `toHaveScreenshot(` or `toMatchAriaSnapshot(` — and ignores
  comment lines. Before 2026-09-07 it grepped `toHaveScreenshot` unfiltered, which after the
  purge matched 13 files of prose: it sailed past the refuse-to-run-the-whole-suite guard, ran
  those files' `@regression` tests under `--update-snapshots` for up to an hour, wrote nothing,
  and died at `git add`.
- **Zero discovered files is a FAILURE** (`::error::`, exit 1). While the suite was empty a
  zero-file run exited 0 with a warning; now baseline-bearing specs exist, so zero means the
  pattern broke — and an empty file list handed to Playwright would sweep the whole suite.
- **`--update-snapshots=all`, never the bare flag.** The bare flag means `changed`, under which
  `toMatchAriaSnapshot` does not generate a MISSING baseline (it does only under `all` or
  `missing`). Under `all` an unchanged PNG is not rewritten, so a re-dispatch commits only real
  changes. Not `missing` either: since Playwright 1.64 that mode passes a run that only creates
  baselines, but it never rewrites an existing one, and every browser bump invalidates the
  tracked PNGs.

## History

On 2026-09-07 every visual and ARIA assertion was deleted with every `specs/**/__snapshots__/`
directory: the design-system programme restyled every surface, and a baseline taken against a
design being replaced only manufactures churn. The doctrine stands for the next redesign — a
programme that restyles every surface drops the baselines first and rebuilds them after it
lands — and the rebuild (ADR-045, P9) followed it. The deleted suite's taxonomy carried over:
ARIA for structure, pixels for theme and layout in `@regression` only, per-platform file names,
pixel baselines for platform surfaces only. What changed is that the darwin set is gone and the
assertions run behind a gate.

## See also

- [08 — Playwright Best Practices](08-playwright-best-practices.md)
- [17 — Island Testing Patterns](17-island-testing-patterns.md)
- [18 — Fixture Quick Reference](18-fixture-quick-reference.md)
- `.claude/rules/e2e-snapshots.md` — the binding core of the authoring rules
- `specs/fixtures/snapshots.ts` — the gate and `settleForSnapshot`
- `playwright.config.ts` — `snapshotPathTemplate`, `updateSnapshots`, comparison defaults
- `.github/workflows/update-snapshots.yml` — the Linux regenerator
- `.github/workflows/ci.yml` — "Run the E2E tests", where CI turns the gate on
