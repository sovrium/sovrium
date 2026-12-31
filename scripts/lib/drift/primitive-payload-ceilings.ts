/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The per-primitive payload ledger `Primitive Payload Ledger`
 * (`scripts/drift/check-primitive-payload-ledger.ts`) holds each adopted library to (ADR-045). Data
 * only, on the model of `island-mount-ceilings.ts`: the check owns the measurement; this module
 * owns the committed numbers.
 *
 * One row per library an adoption commit adds, so its eager cost is READ off
 * the gate rather than estimated:
 *
 *   - `markers` — strings that survive minification in the library's chunks
 *     (the `LAZY_ONLY_LIBRARIES` discipline: proven live on every run);
 *   - `eagerBytes` — ceiling on the bytes of marker-bearing chunks in the
 *     EAGER closure of `island-entry.js` (0 for a lazy-only library);
 *   - `lazyBytes` — ceiling on the bytes of marker-bearing chunks outside it.
 *
 * A row lands in the same commit as its library's first consumer, with the
 * measurement in the trailing comment. There is no `--update` flag: raising a
 * row is a conscious edit that quotes the measurement (eager-budget
 * rule: net eager Δ ≤ 0, or a raise the maintainer accepts).
 *
 * EMPTY: no library has a row, so the gate loud-skips.
 */

export interface PrimitivePayloadCeiling {
  readonly library: string
  readonly markers: readonly string[]
  readonly eagerBytes: number
  readonly lazyBytes: number
}

export const PRIMITIVE_PAYLOAD_CEILINGS: readonly PrimitivePayloadCeiling[] = []
