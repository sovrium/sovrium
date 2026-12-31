/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Top-level `specs/<dir>/` trees that NO rule can select, each with the reason
 * it is tolerated. A ratchet, in the shape this repo already uses for
 * `eslint-suppressions.json` and `stale-red-claims-baseline.json`.
 *
 * The canary in `SpecMappingService.test.ts` enforces this BOTH ways: a tree
 * that becomes unreachable without being listed here fails, and a listed tree
 * that becomes reachable ALSO fails, so entries must be deleted as they are
 * fixed and the list can only shrink. Without the second direction an exemption
 * outlives its cause and the list decays into a permanent excuse.
 *
 * These are documented gaps, not a claim of coverage.
 *
 * @public — consumed by `spec-mapping-service.test.ts`; split out of `spec-mapping-service.ts`
 * to keep that file under its size ceiling
 */
export const UNMAPPED_SPEC_TREES: ReadonlyMap<string, string> = new Map([
  [
    'infrastructure',
    '14 specs. Boot, lock-file, process-lifecycle and packaging contracts that cut across ' +
      'the whole tree; no single source subtree predicts them, and mapping them from a ' +
      'broad root would fire on nearly every change. Needs a deliberate rule, not a guess.',
  ],
  [
    'security',
    '10 specs. Cross-cutting (headers, cookies, CSRF, rate limits) across auth, server and ' +
      'route-setup. Same shape as `infrastructure` — a real gap awaiting a verified mapping.',
  ],
  // `design` is `specs/design/` (one spec), a different tree from
  // `specs/design-system/**`, which the `design` segment of
  // `spec-mapping-service.ts` selects and the canary keys separately.
  ['ecoconception', '2 specs. `ECO_*` levers are read across many subtrees; no single root.'],
  ['footprint', '1 spec. Same cross-cutting shape as `ecoconception`.'],
  ['design', '1 spec. Superseded in practice by `specs/design-system/**`; likely to be moved.'],
  ['fixtures', 'Harness self-tests; specs/fixtures/ is outside MAPPED_SOURCE_ROOTS.'],
  // `perf` left: its measurements are `*.perf.ts`, which no `*.spec.ts` glob collects, so the
  // tree holds no spec for Smart E2E to miss (`docs/infrastructure/testing/performance-check.md`).
  // `demo` left: its one spec moved to `specs/cli/commands/dev-notice.spec.ts`, the CLI rules' reach.
])
