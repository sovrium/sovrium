# Snapshot baselines

> Generated from [`.claude/rules/e2e-snapshots.md`](../../../.claude/rules/e2e-snapshots.md) by `bun run build:agent-instructions`. Do not edit this copy: change the source, then run that command.
>
> **Applies** when you touch `specs/**`, `playwright.config.ts`.
>
> A hook runs in Claude Code only: [guards](../guards.md) gives the command that checks the same thing.

Pixel (`toHaveScreenshot`) and ARIA (`toMatchAriaSnapshot`) baselines are LIVE behind a gate. The
surfaces, the guards and the machinery are
`docs/architecture/testing-strategy/19-per-platform-snapshots.md`; minting and accepting is the
maintainer's.

- **Only in a surface's baselines file** (`*-baselines.spec.ts` / `baselines.spec.ts`), whose
  every baseline-bearing `test.describe` calls `requireSnapshotGate()` (`specs/fixtures/snapshots.ts`)
  first. Without `SOVRIUM_SNAPSHOTS=1` its tests are skipped (`test.skip`, never `test.fixme`); with
  it, a missing baseline fails and writes nothing. Never a snapshot in a functional spec.
- **Baselines come from the Linux regenerator and nowhere else**:
  `.github/workflows/update-snapshots.yml`, dispatched on a pushed branch, commits them only when
  the whole run succeeded. **Never mint one on macOS** (no `UPDATE_SNAPSHOTS=true`, no
  `test:e2e:update-snapshots*` off Linux; the wrapper refuses it), and leave the gate off locally.
- **Never hand-edit or format a committed baseline.** Accepting a diff is a re-dispatch and a
  review of the commit it pushes.
- **Pixels in `@regression` only**; a `@spec` is functional or asserts ARIA, and every ARIA name
  a `@spec` asserts is re-asserted in the file's `@regression` test (the regenerator runs
  `@regression` only). Settle first with `settleForSnapshot(page)`; capture the smallest stable
  region, never one showing a clock, a boot time or the release.
- **The console and the templates get ARIA only**; wider pixel coverage is the maintainer's call
  (ADR-045 D9).
- **A new baselines spec registers its `BaselineSet`** in
  `scripts/drift/check-snapshot-baselines-present.ts`, so `Snapshot Baselines Present` knows its
  files.
- **A programme that restyles every surface drops the baselines first** and rebuilds them, per
  surface, after it lands.
- A baseline is never the only assertion of a behaviour.

Counting what is live (the comment filter is load-bearing: specs mention the assertions in prose):
`grep -rn 'toHaveScreenshot(' specs/ | grep -vE ':[[:space:]]*(//|\*|/\*)'`, the same for
`toMatchAriaSnapshot(`; every file listed must call `requireSnapshotGate()`.
