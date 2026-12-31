# Quality Pipeline — drift sentinels

> **Feature Area**: Infrastructure — Two-tier quality pipeline (CI sentinels)
> **Tier 1 entry point**: `bun run quality`
> **Tier 2 entry point**: `bun run progress`

## US-INFRASTRUCTURE-QUALITY-PIPELINE: TypeScript stdlib drift sentinel

**As a** developer maintaining Sovrium's runTypescript automation validator,
**I want to** make `bun run quality` fail loudly the instant the embedded `lib.*.d.ts`
corpus drifts away from the `typescript` version pinned in `bun.lock`,
**so that** a bump of `typescript` in `package.json` + `bun.lock` that forgets
to regenerate `src/infrastructure/automations/typescript-validator/embedded-ts-lib-types.generated.ts`
fails CI in the same commit — instead of shipping a binary whose in-binary
`ts.CompilerHost` checks a user's automations against an older stdlib.

### Overview

The runTypescript automation validator embeds the entire TypeScript standard
library (`lib.es5.d.ts`, `lib.es2015.collection.d.ts`, …, ~3.9 MB) into the
compiled binary via `with { type: 'file' }` imports in the auto-generated
[`embedded-ts-lib-types.generated.ts`](../../../../src/infrastructure/automations/typescript-validator/embedded-ts-lib-types.generated.ts).
The regenerator script is invoked by `build:binary` AND must be re-run by
hand after a `typescript` bump (per the
[dependency-bump checklist](../../../infrastructure/dependency-bump-checklist.md)).

If a developer bumps `typescript` from 6.0.3 → 6.1.0 in `bun.lock` but does
NOT re-run the regenerator, the binary's compiled-in stdlib remains pinned
at 6.0.3. Type-checking a user's automations against new ES intrinsics
(e.g. `Iterator.from`, `Array.prototype.toSorted`) silently passes against
the stale corpus and fails at runtime.

The drift sentinel holds the two together by:

1. **Stamping** a version marker (`// SOVRIUM_TS_LIB_VERSION: <semver>`) into
   the generated file at the top, written by `generate-embedded-ts-lib-types.ts`.
2. **Verifying** the marker matches `bun.lock`'s resolved `typescript` version
   on every `bun run quality` run via `scripts/drift/check-embedded-ts-version-drift.ts`,
   wired into Tier 1 as a non-cacheable step (sentinels never cache).

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                                                                                                                                                                         | Status |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-QUALITY-TS-LIB-DRIFT-001 | The drift checker (`scripts/drift/check-embedded-ts-version-drift.ts`) exits 1 with a diagnostic mentioning both the regenerate command (`generate-embedded-ts-lib-types`) and the mismatched version when the sentinel disagrees with `bun.lock` | ✅     |
| CLI-QUALITY-TS-LIB-DRIFT-002 | The drift checker exits 0 with clean stderr when the sentinel version matches `bun.lock` (steady state on `main`)                                                                                                                                 | ✅     |

### E2E Spec File

- `specs/infrastructure/quality-pipeline.spec.ts`

### Implementation References

- **Sentinel source**: `src/infrastructure/automations/typescript-validator/embedded-ts-lib-types.generated.ts` (top-of-file `// SOVRIUM_TS_LIB_VERSION:` comment)
- **Regenerator**: `scripts/build/generate-embedded-ts-lib-types.ts` (writes the sentinel from the version in `node_modules/typescript/package.json`)
- **Drift checker**: `scripts/drift/check-embedded-ts-version-drift.ts` (run by `bun run quality` as part of the consolidated Global Drift Check gate, `scripts/quality/check-drift.ts`; also runnable standalone)
- **Dependency-bump runbook**: [`docs/infrastructure/dependency-bump-checklist.md`](../../../infrastructure/dependency-bump-checklist.md)

---

## Coverage Summary

| User Story                         | Title                            | Spec Count           | Status   |
| ---------------------------------- | -------------------------------- | -------------------- | -------- |
| US-INFRASTRUCTURE-QUALITY-PIPELINE | TypeScript stdlib drift sentinel | 2                    | Complete |
| **Total**                          |                                  | **2 + 1 regression** |          |
